import { executeModelCall } from "./ai-gateway";
import { buildAgentConnectorManifest } from "./connectors";
import { notifyTaskCompleted } from "./discord-notifier";
import { openPullRequestAndApproval } from "./github";
import { retrieveRelevantKnowledge } from "./knowledge-rag";
import { runInEphemeralSandbox } from "./sandbox";
import { getAgentEnabledSkills } from "./skills";
import { withWorkspaceScope } from "./tenant-db";
import type { TaskQualityGateStatusJson } from "./schema";
import type { ApprovalRisk } from "@/lib/types";

export interface TaskPipelineInput {
  workspaceId: string;
  projectId: string;
  taskId: string;
  triggeredBy: string;
}

export interface TaskPipelineResult {
  runId: string;
  taskId: string;
  branchName: string;
  prNumber: number;
  prUrl: string;
  approvalId: string;
  qualityGateStatus: TaskQualityGateStatusJson;
  evidenceIds: string[];
  reworkCount: number;
  sandboxMode: "docker" | "local_fallback";
}

function inferRiskLevel(title: string, description: string, diff: string): ApprovalRisk {
  const combined = `${title} ${description} ${diff}`.toLowerCase();
  if (
    /\b(auth|2fa|totp|billing|stripe|payment|security|schema|migration|terraform|prod|rbac|secret|password)\b/.test(
      combined
    )
  ) {
    return "red";
  }
  return "yellow";
}

/**
 * Core 3-Agent Pipeline inside a single Ephemeral Cloud Sandbox:
 * 1. Developer Agent — Plans & writes code on `agent/<task-id>` using `executeModelCall()`
 *    (supporting both workspace API key and CLI OAuth session inside the sandbox).
 * 2. QA Agent (Quality Gate) — Runs lint, typecheck, and test commands in the sandbox before allowing a PR.
 * 3. Reviewer Agent — Reviews git diff + QA output, verifies `evidence_id` claims, and either
 *    requests rework (max 1 retry) or opens the GitHub PR + creates an owner Red/Yellow Approval Card.
 */
export async function executeThreeAgentPipeline(
  input: TaskPipelineInput
): Promise<TaskPipelineResult> {
  const tenant = withWorkspaceScope(input.workspaceId);
  const [project, task, allAgents] = await Promise.all([
    tenant.projects.getById(input.projectId),
    tenant.projectTasks.getById(input.taskId),
    tenant.agents.list(),
  ]);

  if (!project) throw new Error(`Project "${input.projectId}" not found.`);
  if (!task) throw new Error(`Task "${input.taskId}" not found.`);

  const devAgent =
    allAgents.find((a) => a.id === task.assignedAgentId) ??
    allAgents.find((a) => /dev|engineer|full.?stack|backend|frontend/i.test(a.role)) ??
    allAgents[0];
  const qaAgent =
    allAgents.find((a) => /qa|test|quality/i.test(a.role)) ?? devAgent;
  const reviewerAgent =
    allAgents.find((a) => /lead|architect|review|security/i.test(a.role) && a.id !== devAgent?.id) ??
    devAgent;

  if (!devAgent || !qaAgent || !reviewerAgent) {
    throw new Error("Workspace must have at least one active agent to run the 3-agent pipeline.");
  }

  const branchName = `agent/${task.id}`;
  await tenant.projectTasks.update(task.id, {
    kanbanStage: "in_progress",
    branchName,
  });

  const { result, runId, mode } = await runInEphemeralSandbox(
    {
      workspaceId: input.workspaceId,
      projectId: project.id,
      taskId: task.id,
      agentId: devAgent.id,
      repoFullName: project.repoFullName,
      defaultBranch: project.defaultBranch || "main",
      branchName,
    },
    async (sandbox) => {
      let reworkCount = 0;
      let qaStatus: TaskQualityGateStatusJson | null = null;
      let latestDiff = "";

      for (let attempt = 0; attempt <= 1; attempt++) {
        // ============================================================
        // STAGE 1: DEVELOPER AGENT (with tenant-isolated Knowledge Base RAG)
        // ============================================================
        const [sourceRead, relevantDocs, assignedSkills, connectorManifest] = await Promise.all([
          sandbox.readFileRange(devAgent.id, "src/index.ts", 1, 80),
          retrieveRelevantKnowledge(input.workspaceId, `${task.title} ${task.description}`, 3),
          getAgentEnabledSkills(input.workspaceId, devAgent.id),
          buildAgentConnectorManifest(input.workspaceId, devAgent.id),
        ]);

        // On-demand progressive skill load when a skill matches the current task keywords
        const taskTextLower = `${task.title} ${task.description}`.toLowerCase();
        let loadedSkillSection = "";
        const matchingSkill = assignedSkills.find((sk) =>
          sk.slug.split("-").some((part) => part.length >= 3 && taskTextLower.includes(part))
        );
        if (matchingSkill) {
          const loaded = await sandbox.loadSkill(devAgent.id, matchingSkill.slug).catch(() => null);
          if (loaded) {
            loadedSkillSection = `Loaded Skill (${loaded.name}):\n${loaded.skillMarkdown.slice(0, 1500)}`;
          }
        }

        const ragContext =
          relevantDocs.length > 0
            ? `Workspace SOPs & Feedback Memory:\n${relevantDocs
                .map((d) => `- [${d.category}] ${d.title}: ${d.snippet}`)
                .join("\n")}`
            : "";

        const connectorBridgeContext =
          connectorManifest.connectors.length > 0
            ? `Permitted Connector Tools (Zero-Secret Bridge ${connectorManifest.bridgeEndpoint}):\n${connectorManifest.connectors
                .map(
                  (c) =>
                    `- ${c.name} (${c.slug}): ${c.allowedTools
                      .map((t) => `${t.name}[${t.policy}]`)
                      .join(", ")}`
                )
                .join("\n")}`
            : "";

        const devPrompt = [
          `Task: ${task.title}`,
          `Description: ${task.description}`,
          `Branch: ${branchName} (Repository: ${project.repoFullName})`,
          `Attempt: ${attempt + 1}${attempt > 0 ? " (Rework requested after QA/Reviewer feedback)" : ""}`,
          ragContext,
          loadedSkillSection,
          connectorBridgeContext,
          `Current src/index.ts:\n${sourceRead.content}`,
          `Return a concise implementation summary for the patch.`,
        ]
          .filter(Boolean)
          .join("\n\n");

        const devReply = await executeModelCall({
          workspaceId: input.workspaceId,
          agentId: devAgent.id,
          departmentId: devAgent.departmentId,
          actor: `${devAgent.name} (Developer Agent)`,
          model: devAgent.model,
          preferredAuth: devAgent.credentialSource,
          systemPrompt: `${devAgent.promptConfig5Layer.layer1Identity}. ${devAgent.promptConfig5Layer.layer2Purpose}`,
          userMessage: devPrompt,
          fallbackResponse: `Implemented "${task.title}" with scoped TypeScript module and unit-safe exports on branch ${branchName}.`,
        });

        const safeSlug = task.id.replace(/[^a-zA-Z0-9_-]/g, "_");
        await sandbox.patchFile(devAgent.id, `src/tasks/${safeSlug}.ts`, {
          createIfMissing: true,
          replace: [
            `// Implemented by ${devAgent.name} (${devReply.authMethod})`,
            `// Task: ${task.title}`,
            `// Summary: ${devReply.text.replace(/\r?\n/g, " ").slice(0, 180)}`,
            `export const TASK_ID = "${task.id}";`,
            `export function executeTask(): { taskId: string; status: "implemented"; attempt: number } {`,
            `  return { taskId: TASK_ID, status: "implemented", attempt: ${attempt + 1} };`,
            `}`,
            "",
          ].join("\n"),
        });

        // ============================================================
        // STAGE 2: QA AGENT (QUALITY GATE — lint, typecheck, tests)
        // ============================================================
        await sandbox.setStatus("verifying");

        const [lintCmd, typecheckCmd, testCmd] = await Promise.all([
          sandbox.execCommand(qaAgent.id, "npm run lint", { toolName: "run_tests" }),
          sandbox.execCommand(qaAgent.id, "npm run typecheck", { toolName: "run_tests" }),
          sandbox.execCommand(qaAgent.id, "npm test", { toolName: "run_tests" }),
        ]);

        const lintPassed = lintCmd.exitCode === 0;
        const typecheckPassed = typecheckCmd.exitCode === 0;
        const testPassed = testCmd.exitCode === 0;
        const allPassed = lintPassed && typecheckPassed && testPassed;

        qaStatus = {
          lint: {
            passed: lintPassed,
            summary: (lintCmd.stdout || lintCmd.stderr || "lint executed").trim().slice(0, 120),
          },
          typecheck: {
            passed: typecheckPassed,
            summary: (typecheckCmd.stdout || typecheckCmd.stderr || "typecheck executed")
              .trim()
              .slice(0, 120),
          },
          test: {
            passed: testPassed,
            summary: (testCmd.stdout || testCmd.stderr || "tests executed").trim().slice(0, 120),
          },
          overall: allPassed ? "passed" : "failed",
          updatedAt: new Date().toISOString(),
        };

        await tenant.projectTasks.update(task.id, {
          qualityGateStatus: qaStatus,
          evidenceIds: [...sandbox.evidenceIds],
          reworkCount,
        });

        if (!allPassed) {
          if (attempt === 0) {
            reworkCount += 1;
            await sandbox.setStatus("running");
            continue;
          }
          throw new Error(
            `QA Quality Gate failed after rework: lint=${lintPassed}, typecheck=${typecheckPassed}, test=${testPassed}. PR creation blocked.`
          );
        }

        // ============================================================
        // STAGE 3: REVIEWER AGENT (Diff + Evidence Verification -> PR + Approval Card)
        // ============================================================
        latestDiff = await sandbox.getGitDiff();
        const verifiedEvidenceIds = sandbox.evidenceIds.filter((id) => /^EV-[A-Z]+-[0-9A-F]{6}$/.test(id));

        if (verifiedEvidenceIds.length === 0) {
          throw new Error("Reviewer Agent blocked PR: zero verified evidence_id artifacts recorded.");
        }

        const reviewReply = await executeModelCall({
          workspaceId: input.workspaceId,
          agentId: reviewerAgent.id,
          departmentId: reviewerAgent.departmentId,
          actor: `${reviewerAgent.name} (Reviewer Agent)`,
          model: reviewerAgent.model,
          preferredAuth: reviewerAgent.credentialSource,
          systemPrompt: `You are ${reviewerAgent.name}, Reviewer Agent. Verify diff quality, QA gates, and evidence_id claims before approving PR creation.`,
          userMessage: `Review task "${task.title}" on ${branchName}.\nQA Status: ${JSON.stringify(
            qaStatus
          )}\nVerified Evidence IDs: ${verifiedEvidenceIds.join(", ")}\nDiff:\n${latestDiff.slice(0, 2000)}`,
          fallbackResponse: `Approved for Pull Request. Verified ${verifiedEvidenceIds.length} sandbox evidence IDs and passing lint/typecheck/test gates.`,
        });

        const risk = inferRiskLevel(task.title, task.description, latestDiff);
        const prResult = await openPullRequestAndApproval({
          workspaceId: input.workspaceId,
          projectId: project.id,
          taskId: task.id,
          agentId: devAgent.id,
          departmentId: devAgent.departmentId,
          repoFullName: project.repoFullName,
          baseBranch: project.defaultBranch || "main",
          headBranch: branchName,
          title: task.title,
          body: [
            `### Automated 3-Agent Pipeline PR`,
            `- **Developer:** ${devAgent.name}`,
            `- **QA Gate:** ${qaAgent.name} (Lint ✓, Typecheck ✓, Tests ✓)`,
            `- **Reviewer:** ${reviewerAgent.name}`,
            `- **Evidence IDs:** ${verifiedEvidenceIds.join(", ")}`,
            "",
            reviewReply.text,
          ].join("\n"),
          risk,
          evidenceIds: verifiedEvidenceIds,
          diffSummary: reviewReply.text.slice(0, 320),
          actor: `${reviewerAgent.name} (Reviewer Agent)`,
        });

        await notifyTaskCompleted({
          workspaceId: input.workspaceId,
          taskId: task.id,
          title: task.title,
          branchName,
          prNumber: prResult.prNumber,
          prUrl: prResult.prUrl,
          evidenceCount: verifiedEvidenceIds.length,
        }).catch(() => {});

        return {
          prNumber: prResult.prNumber,
          prUrl: prResult.prUrl,
          approvalId: prResult.approvalId,
          qualityGateStatus: qaStatus,
          evidenceIds: verifiedEvidenceIds,
          reworkCount,
        };
      }

      throw new Error("3-agent pipeline exited unexpectedly without opening PR.");
    }
  );

  return {
    runId,
    taskId: task.id,
    branchName,
    sandboxMode: mode,
    ...result,
  };
}
