import { directivesPromptForAgent } from "./jarvis-ceo";
import { composeAgentSystemPrompt, executeModelCall, isAIGatewayError, type ModelCallResult } from "./ai-gateway";
import { buildAgentConnectorManifest } from "./connectors";
import { notifyTaskCompleted } from "./discord-notifier";
import { openPullRequestAndApproval } from "./github";
import { retrieveRelevantKnowledge } from "./knowledge-rag";
import { runInEphemeralSandbox, validateEditablePath, type SandboxFileEdit, type SandboxSession } from "./sandbox";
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
  commitSha: string;
  filesChanged: string[];
  qualityGateStatus: TaskQualityGateStatusJson;
  evidenceIds: string[];
  reworkCount: number;
  sandboxMode: "docker" | "local_fallback";
  modelCostUsd: number;
}

/**
 * Error raised by the pipeline. `retryable=false` means re-running the same job cannot succeed
 * without a human change (missing provider, failing QA, reviewer rejection, bad config).
 */
export class PipelineError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.name = "PipelineError";
    this.retryable = retryable;
  }
}

/** A single QA check result. `skipped=true` means the repo has no such script (not configured). */
export interface QaCheckResult {
  passed: boolean;
  skipped: boolean;
  summary: string;
  command?: string;
  exitCode?: number;
}

/** Stored in `project_tasks.quality_gate_status` (extra fields are a superset of TaskQualityGateStatusJson). */
export interface PipelineQualityGateStatus extends TaskQualityGateStatusJson {
  lint: QaCheckResult;
  typecheck: QaCheckResult;
  test: QaCheckResult;
  install?: QaCheckResult;
}

const MAX_ATTEMPTS = 2; // 1 initial + 1 rework
const TREE_MAX_PATHS = 1500;
const FILE_MAX_CHARS = 24_000;
const CONTEXT_MAX_CHARS = 120_000;
const MAX_FILES_IN_CONTEXT = 25;
const MAX_EDITS = 40;
const DEV_MAX_OUTPUT_TOKENS = 16_000;
const DEV_CLI_TIMEOUT_MS = 10 * 60_000;
const QA_TIMEOUT_MS = 10 * 60_000;

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|svgz|woff2?|ttf|otf|eot|pdf|zip|gz|tgz|tar|7z|rar|mp[34]|mov|avi|wasm|exe|dll|so|dylib|jar|class|bin|dat|sqlite|db)$/i;
const LOCKFILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "npm-shrinkwrap.json", "bun.lockb"]);
const ALWAYS_INCLUDE = ["package.json", "README.md", "readme.md", "tsconfig.json"];
const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "add", "fix", "make", "should", "when", "use",
  "new", "all", "are", "not", "can", "will", "has", "have", "task", "please", "need", "able", "also", "only",
]);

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

function keywordsOf(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    )
  );
}

function rankPathsByRelevance(paths: string[], text: string): string[] {
  const kws = keywordsOf(text);
  const lowerText = text.toLowerCase();
  return paths
    .map((p) => {
      const lp = p.toLowerCase();
      let score = 0;
      if (lowerText.includes(lp)) score += 100; // path mentioned verbatim in the task / QA output
      const base = lp.split("/").pop() ?? lp;
      if (base.length >= 4 && lowerText.includes(base)) score += 20;
      for (const k of kws) if (lp.includes(k)) score += 3;
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p);
}

function isTextCandidate(p: string): boolean {
  const base = p.split("/").pop() ?? p;
  return !BINARY_EXT.test(p) && !LOCKFILES.has(base) && !p.includes("/dist/") && !p.startsWith("dist/");
}

function tail(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `…${t.slice(-max)}` : t;
}

/** Parses the Developer Agent's tagged edit format. */
export function parseDeveloperEdits(reply: string): { summary: string; edits: SandboxFileEdit[] } {
  const summary = (reply.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] ?? "").trim();
  const edits: SandboxFileEdit[] = [];
  const stripEdge = (s: string) => s.replace(/^\r?\n/, "").replace(/\r?\n$/, "");

  const tagRe = /<(write|replace|delete)\s+path="([^"]+)"\s*(\/>|>([\s\S]*?)<\/\1>)/gi;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(reply)) !== null) {
    const action = m[1].toLowerCase() as SandboxFileEdit["action"];
    const filePath = m[2].trim();
    const body = m[4] ?? "";
    if (action === "delete") {
      edits.push({ path: filePath, action: "delete" });
    } else if (action === "write") {
      let content = stripEdge(body);
      if (!content.endsWith("\n")) content += "\n";
      edits.push({ path: filePath, action: "write", content });
    } else {
      const search = body.match(/<search>([\s\S]*?)<\/search>/i)?.[1];
      const replacement = body.match(/<with>([\s\S]*?)<\/with>/i)?.[1];
      if (search === undefined || replacement === undefined) {
        throw new PipelineError(`Developer Agent produced a malformed <replace> block for "${filePath}" (needs <search> and <with>).`);
      }
      edits.push({ path: filePath, action: "replace", search: stripEdge(search), replace: stripEdge(replacement) });
    }
  }
  return { summary, edits };
}

const DEVELOPER_OUTPUT_CONTRACT = `
OUTPUT FORMAT (strict). Respond with:
<summary>One short paragraph describing the change.</summary>
followed by one or more edit blocks:

1. Full-file write (new files, or rewriting a whole file):
<write path="relative/path/to/file.ext">
...complete file content...
</write>

2. Targeted search/replace in an existing file (search text must match the CURRENT file exactly, once):
<replace path="relative/path/to/file.ext">
<search>
...exact existing lines...
</search>
<with>
...replacement lines...
</with>
</replace>

3. Delete a file:
<delete path="relative/path/to/file.ext"/>

Rules: paths are relative to the repository root; never touch .git/, node_modules/, .agents/, .env files or credentials;
make the smallest complete change that fulfils the task; keep existing code style; do not output anything outside these tags except the summary.`;

async function readPackageScripts(
  sandbox: SandboxSession,
  agentId: string
): Promise<{ hasPackageJson: boolean; scripts: Record<string, string>; error?: string }> {
  const pkg = await sandbox.readFile(agentId, "package.json", 200_000);
  if (!pkg) return { hasPackageJson: false, scripts: {} };
  try {
    const parsed = JSON.parse(pkg.content) as { scripts?: Record<string, string> };
    return { hasPackageJson: true, scripts: parsed.scripts ?? {} };
  } catch (err) {
    return { hasPackageJson: true, scripts: {}, error: `package.json is not valid JSON: ${(err as Error).message}` };
  }
}

function packageRunner(files: Set<string>): string {
  if (files.has("pnpm-lock.yaml")) return "corepack enable >/dev/null 2>&1; pnpm run";
  if (files.has("yarn.lock")) return "corepack enable >/dev/null 2>&1; yarn run";
  return "npm run";
}

/**
 * QA Quality Gate: runs ONLY scripts that really exist in the repo's package.json.
 * Missing scripts are reported as skipped ("not configured") — never as passed.
 */
async function runQualityGate(
  sandbox: SandboxSession,
  qaAgentId: string,
  installState: { pkgFingerprint: string | null; result: QaCheckResult | null }
): Promise<{ status: PipelineQualityGateStatus; failureReport: string; ranAny: boolean; anyFailed: boolean }> {
  const { hasPackageJson, scripts, error: pkgError } = await readPackageScripts(sandbox, qaAgentId);
  const files = new Set(await sandbox.listFiles().catch(() => [] as string[]));

  const pickScript = (candidates: string[]) => candidates.find((c) => typeof scripts[c] === "string" && scripts[c].trim());
  const lintScript = pickScript(["lint"]);
  const typecheckScript = pickScript(["typecheck", "type-check", "check-types", "tsc"]);
  const testScriptRaw = pickScript(["test"]);
  // npm's init placeholder is not a real test suite.
  const testScript =
    testScriptRaw && /no test specified/i.test(scripts[testScriptRaw] ?? "") ? undefined : testScriptRaw;

  const notConfigured = (label: string, script: string): QaCheckResult => ({
    passed: false,
    skipped: true,
    summary: hasPackageJson
      ? `Not configured: no "${script}" script in package.json.`
      : `Not configured: repository has no package.json.`,
  });

  const failureParts: string[] = [];
  if (pkgError) failureParts.push(pkgError);

  const configured = [lintScript, typecheckScript, testScript].filter(Boolean) as string[];
  let installResult: QaCheckResult | null = null;

  if (configured.length > 0 && !pkgError) {
    const pkg = await sandbox.readFile(qaAgentId, "package.json", 200_000);
    const fingerprint = pkg?.content ?? "";
    if (installState.pkgFingerprint !== fingerprint || !installState.result) {
      const inst = await sandbox.installDependencies(qaAgentId);
      installState.pkgFingerprint = fingerprint;
      installState.result = inst
        ? {
            passed: inst.exitCode === 0,
            skipped: false,
            command: "dependency install",
            exitCode: inst.exitCode,
            summary:
              inst.exitCode === 0
                ? "Dependencies installed."
                : `Dependency install failed (exit ${inst.exitCode}): ${tail(inst.stderr || inst.stdout, 300)}`,
          }
        : null;
      if (inst && inst.exitCode !== 0) {
        failureParts.push(`Dependency install failed:\n${tail(`${inst.stdout}\n${inst.stderr}`, 2500)}`);
      }
    }
    installResult = installState.result;
  }

  const runner = packageRunner(files);
  const runCheck = async (label: string, script: string | undefined, fallbackName: string): Promise<QaCheckResult> => {
    if (!script) return notConfigured(label, fallbackName);
    if (pkgError) {
      return { passed: false, skipped: false, summary: pkgError };
    }
    if (installResult && !installResult.passed) {
      return {
        passed: false,
        skipped: false,
        summary: `Not run: dependency install failed. ${installResult.summary}`.slice(0, 300),
      };
    }
    const command = `${runner} ${script}`;
    const res = await sandbox.execCommand(qaAgentId, command, { toolName: "run_tests", timeoutMs: QA_TIMEOUT_MS });
    const output = `${res.stdout}\n${res.stderr}`;
    if (res.exitCode !== 0) {
      failureParts.push(`${label} failed (\`${command}\`, exit ${res.exitCode}${res.timedOut ? ", timed out" : ""}):\n${tail(output, 3000)}`);
    }
    return {
      passed: res.exitCode === 0,
      skipped: false,
      command,
      exitCode: res.exitCode,
      summary:
        res.exitCode === 0
          ? `\`${command}\` passed.${output.trim() ? ` ${tail(output, 160)}` : ""}`.slice(0, 300)
          : `\`${command}\` failed (exit ${res.exitCode}${res.timedOut ? ", timed out" : ""}): ${tail(output, 220)}`.slice(0, 300),
    };
  };

  const lint = await runCheck("Lint", lintScript, "lint");
  const typecheck = await runCheck("Typecheck", typecheckScript, "typecheck");
  const test = await runCheck("Tests", testScript, "test");

  const checks = [lint, typecheck, test];
  const ranAny = checks.some((c) => !c.skipped);
  const anyFailed = checks.some((c) => !c.skipped && !c.passed) || Boolean(pkgError);

  const status: PipelineQualityGateStatus = {
    lint,
    typecheck,
    test,
    ...(installResult ? { install: installResult } : {}),
    // "pending" = nothing could be verified automatically (no QA scripts configured).
    overall: anyFailed ? "failed" : ranAny ? "passed" : "pending",
    updatedAt: new Date().toISOString(),
  };
  return { status, failureReport: failureParts.join("\n\n"), ranAny, anyFailed };
}

function describeCheck(name: string, c: QaCheckResult): string {
  if (c.skipped) return `- **${name}:** skipped — ${c.summary}`;
  return `- **${name}:** ${c.passed ? "passed" : "FAILED"} — ${c.summary}`;
}

function qaSummaryLine(status: PipelineQualityGateStatus): string {
  const fmt = (n: string, c: QaCheckResult) => `${n} ${c.skipped ? "not configured" : c.passed ? "passed" : "failed"}`;
  const base = [fmt("lint", status.lint), fmt("typecheck", status.typecheck), fmt("tests", status.test)].join(", ");
  return status.overall === "pending"
    ? `No automated QA scripts are configured in this repository (${base}); the change is unverified by CI — review carefully.`
    : `Automated QA: ${base}.`;
}

/**
 * Core 3-Agent Pipeline inside a single Ephemeral Sandbox:
 * 1. Developer Agent — reads the real repo (file tree + relevant files) and returns structured file
 *    edits, which are validated and applied on `agent/<task-id>`.
 * 2. QA Agent (Quality Gate) — runs the repo's real lint / typecheck / test scripts (skipping, and
 *    reporting as "not configured", any that do not exist). Failures are fed back for one rework.
 * 3. Reviewer Agent — reviews the diff + QA output and either requests rework (max 1) or approves;
 *    on approval the branch is committed + pushed and a real GitHub PR + owner approval card is opened.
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

  if (!project) throw new PipelineError(`Project "${input.projectId}" not found.`);
  if (!task) throw new PipelineError(`Task "${input.taskId}" not found.`);

  const devAgent =
    allAgents.find((a) => a.id === task.assignedAgentId) ??
    allAgents.find((a) => /dev|engineer|full.?stack|backend|frontend/i.test(a.role)) ??
    allAgents[0];
  const qaAgent = allAgents.find((a) => /qa|test|quality/i.test(a.role)) ?? devAgent;
  const reviewerAgent =
    allAgents.find((a) => /lead|architect|review|security/i.test(a.role) && a.id !== devAgent?.id) ?? devAgent;

  if (!devAgent || !qaAgent || !reviewerAgent) {
    throw new PipelineError("Workspace must have at least one active agent to run the 3-agent pipeline.");
  }

  const branchName = `agent/${task.id}`;
  await tenant.projectTasks.update(task.id, {
    kanbanStage: "in_progress",
    branchName,
  });

  const modelCalls: ModelCallResult[] = [];
  const call = async (args: Parameters<typeof executeModelCall>[0]) => {
    const res = await executeModelCall({
      projectId: project.id,
      taskId: task.id,
      priority: task.priority,
      ...args,
    });
    modelCalls.push(res);
    return res;
  };
  let lastQaStatus: PipelineQualityGateStatus | null = null;

  try {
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
        let feedback = "";
        const editedPaths = new Set<string>();
        const installState: { pkgFingerprint: string | null; result: QaCheckResult | null } = {
          pkgFingerprint: null,
          result: null,
        };

        const [relevantDocs, assignedSkills, connectorManifest] = await Promise.all([
          retrieveRelevantKnowledge(input.workspaceId, `${task.title} ${task.description}`, 3),
          getAgentEnabledSkills(input.workspaceId, devAgent.id),
          buildAgentConnectorManifest(input.workspaceId, devAgent.id),
        ]);

        // On-demand progressive skill load when a skill matches the current task keywords
        const taskText = `${task.title}\n${task.description}`;
        const taskTextLower = taskText.toLowerCase();
        let loadedSkillSection = "";
        const matchingSkill = assignedSkills.find((sk) =>
          sk.slug.split("-").some((part) => part.length >= 3 && taskTextLower.includes(part))
        );
        if (matchingSkill) {
          const loaded = await sandbox.loadSkill(devAgent.id, matchingSkill.slug).catch(() => null);
          if (loaded) loadedSkillSection = `Loaded Skill (${loaded.name}):\n${loaded.skillMarkdown.slice(0, 1500)}`;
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
                .map((c) => `- ${c.name} (${c.slug}): ${c.allowedTools.map((t) => `${t.name}[${t.policy}]`).join(", ")}`)
                .join("\n")}`
            : "";

        const devDirectives = await directivesPromptForAgent(input.workspaceId, devAgent).catch(() => "");
        const devSystem = `${composeAgentSystemPrompt(devAgent.promptConfig5Layer)}${devDirectives}\n\nYou are the Developer Agent in an automated pipeline. You edit a real Git repository by emitting structured file edits.\n${DEVELOPER_OUTPUT_CONTRACT}`;

        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          // ============================================================
          // STAGE 1: DEVELOPER AGENT — real repository context + structured edits
          // ============================================================
          await sandbox.setStatus("running");
          const allFiles = await sandbox.listFiles();
          if (allFiles.length === 0) {
            throw new PipelineError(`Repository ${project.repoFullName} has no tracked files on ${project.defaultBranch || "main"}.`);
          }
          const textFiles = allFiles.filter(isTextCandidate);
          const treeListing =
            allFiles.slice(0, TREE_MAX_PATHS).join("\n") +
            (allFiles.length > TREE_MAX_PATHS ? `\n… (${allFiles.length - TREE_MAX_PATHS} more files not shown)` : "");

          // Ask the developer model which files it needs to see (bounded), then union with heuristics.
          const selection = await call({
            workspaceId: input.workspaceId,
            agentId: devAgent.id,
            departmentId: devAgent.departmentId,
            actor: `${devAgent.name} (Developer Agent: file selection)`,
            model: devAgent.model,
            preferredAuth: devAgent.credentialSource,
            skipSkillIndex: true,
            maxTokens: 800,
            systemPrompt:
              "You are a senior engineer choosing which repository files to open before implementing a task. Reply ONLY with <files>…</files> containing up to 15 repository-relative paths, one per line, chosen from the provided tree.",
            userMessage: [
              `Task: ${task.title}`,
              `Description: ${task.description}`,
              feedback ? `Previous attempt feedback:\n${tail(feedback, 3000)}` : "",
              `Repository file tree:\n${treeListing}`,
            ]
              .filter(Boolean)
              .join("\n\n"),
          });
          const fileSet = new Set(allFiles);
          const modelPicked = (selection.text.match(/<files>([\s\S]*?)<\/files>/i)?.[1] ?? selection.text)
            .split(/\r?\n/)
            .map((l) => l.trim().replace(/^[-*\d.)\s`]+/, "").replace(/`$/, ""))
            .filter((p) => fileSet.has(p));

          const ordered = Array.from(
            new Set([
              ...Array.from(editedPaths).filter((p) => fileSet.has(p)),
              ...rankPathsByRelevance(textFiles, feedback).slice(0, 8),
              ...modelPicked,
              ...ALWAYS_INCLUDE.filter((p) => fileSet.has(p)),
              ...rankPathsByRelevance(textFiles, taskText).slice(0, 10),
            ])
          ).filter(isTextCandidate);

          const fileSections: string[] = [];
          let budget = CONTEXT_MAX_CHARS;
          for (const p of ordered) {
            if (fileSections.length >= MAX_FILES_IN_CONTEXT || budget <= 2000) break;
            const read = await sandbox.readFile(devAgent.id, p, Math.min(FILE_MAX_CHARS, budget));
            if (!read || read.content.includes("\u0000")) continue;
            const section = `<file path="${p}"${read.truncated ? ' truncated="true"' : ""}>\n${read.content}\n</file>`;
            fileSections.push(section);
            budget -= section.length;
          }

          const devPrompt = [
            `Task: ${task.title}`,
            `Description:\n${task.description}`,
            `Repository: ${project.repoFullName} (working branch ${branchName}, based on ${project.defaultBranch || "main"})`,
            `Attempt: ${attempt + 1} of ${MAX_ATTEMPTS}`,
            feedback
              ? `REWORK REQUIRED — the previous attempt's changes are still applied (shown below in their current state). Fix these problems:\n${tail(feedback, 8000)}`
              : "",
            ragContext,
            loadedSkillSection,
            connectorBridgeContext,
            `Repository file tree:\n${treeListing}`,
            `Current contents of relevant files:\n${fileSections.join("\n\n")}`,
            `Now implement the task using the OUTPUT FORMAT.`,
          ]
            .filter(Boolean)
            .join("\n\n");

          const devReply = await call({
            workspaceId: input.workspaceId,
            agentId: devAgent.id,
            departmentId: devAgent.departmentId,
            actor: `${devAgent.name} (Developer Agent)`,
            model: devAgent.model,
            preferredAuth: devAgent.credentialSource,
            systemPrompt: devSystem,
            userMessage: devPrompt,
            maxTokens: DEV_MAX_OUTPUT_TOKENS,
            cliTimeoutMs: DEV_CLI_TIMEOUT_MS,
          });

          const { summary: devSummary, edits } = parseDeveloperEdits(devReply.text);
          if (edits.length === 0) {
            throw new PipelineError(
              `Developer Agent returned no file edits. Model reply began: "${devReply.text.slice(0, 300).replace(/\s+/g, " ")}"`
            );
          }
          if (edits.length > MAX_EDITS) {
            throw new PipelineError(`Developer Agent proposed ${edits.length} edits (limit ${MAX_EDITS}); task is too large for one run — split it.`);
          }
          // Validate every path before applying anything.
          for (const e of edits) e.path = validateEditablePath(e.path);

          const applyErrors: string[] = [];
          for (const e of edits) {
            try {
              await sandbox.applyEdit(devAgent.id, e);
              editedPaths.add(e.path);
            } catch (err) {
              applyErrors.push(`${e.action} ${e.path}: ${(err as Error).message}`);
            }
          }
          if (applyErrors.length > 0) {
            if (attempt + 1 < MAX_ATTEMPTS) {
              reworkCount += 1;
              feedback = `Some edits could not be applied:\n${applyErrors.join("\n")}\nUse exact search text copied from the current file, or a full <write>.`;
              continue;
            }
            throw new PipelineError(`Developer Agent edits could not be applied after rework:\n${applyErrors.join("\n")}`);
          }

          const diffNow = await sandbox.getGitDiff();
          if (!diffNow.replace(/\s/g, "")) {
            if (attempt + 1 < MAX_ATTEMPTS) {
              reworkCount += 1;
              feedback = "Your edits produced no change to the repository. Make the actual code change required by the task.";
              continue;
            }
            throw new PipelineError("Developer Agent edits produced an empty diff after rework.");
          }

          // ============================================================
          // STAGE 2: QA AGENT — real repo scripts only
          // ============================================================
          await sandbox.setStatus("verifying");
          const qa = await runQualityGate(sandbox, qaAgent.id, installState);
          lastQaStatus = qa.status;
          await tenant.projectTasks.update(task.id, {
            qualityGateStatus: qa.status,
            evidenceIds: [...sandbox.evidenceIds],
            reworkCount,
          });

          if (qa.anyFailed) {
            if (attempt + 1 < MAX_ATTEMPTS) {
              reworkCount += 1;
              feedback = `QA quality gate failed:\n${qa.failureReport}`;
              continue;
            }
            throw new PipelineError(
              `QA Quality Gate failed after rework — PR creation blocked.\n${[
                describeCheck("Lint", qa.status.lint),
                describeCheck("Typecheck", qa.status.typecheck),
                describeCheck("Tests", qa.status.test),
              ].join("\n")}`
            );
          }

          // ============================================================
          // STAGE 3: REVIEWER AGENT — diff + QA review, real verdict
          // ============================================================
          const latestDiff = await sandbox.getGitDiff();
          const verifiedEvidenceIds = sandbox.evidenceIds.filter((id) => /^EV-[A-Z]+-[0-9A-F]{6}$/.test(id));
          if (verifiedEvidenceIds.length === 0) {
            throw new PipelineError("Reviewer Agent blocked PR: zero verified evidence_id artifacts recorded.");
          }

          const qaReport = [
            describeCheck("Lint", qa.status.lint),
            describeCheck("Typecheck", qa.status.typecheck),
            describeCheck("Tests", qa.status.test),
          ].join("\n");

          const reviewReply = await call({
            workspaceId: input.workspaceId,
            agentId: reviewerAgent.id,
            departmentId: reviewerAgent.departmentId,
            actor: `${reviewerAgent.name} (Reviewer Agent)`,
            model: reviewerAgent.model,
            preferredAuth: reviewerAgent.credentialSource,
            maxTokens: 1500,
            systemPrompt: `${composeAgentSystemPrompt(reviewerAgent.promptConfig5Layer)}${await directivesPromptForAgent(input.workspaceId, reviewerAgent).catch(() => "")}\n\nYou are the Reviewer Agent. Judge whether the diff correctly and safely implements the task. Note that QA checks marked "skipped" were NOT run. Reply with:\n<verdict>approve</verdict> or <verdict>request_changes</verdict>\n<notes>Concise review notes: what the change does, any risks, and (if requesting changes) exactly what must be fixed.</notes>`,
            userMessage: [
              `Task: ${task.title}`,
              `Description:\n${task.description}`,
              `Developer summary: ${devSummary || "(none provided)"}`,
              `QA results:\n${qaReport}`,
              `Diff (${latestDiff.length > 30_000 ? "truncated" : "complete"}):\n${latestDiff.slice(0, 30_000)}`,
            ].join("\n\n"),
          });

          const verdict = (reviewReply.text.match(/<verdict>\s*([a-z_]+)\s*<\/verdict>/i)?.[1] ?? "").toLowerCase();
          const reviewNotes = (reviewReply.text.match(/<notes>([\s\S]*?)<\/notes>/i)?.[1] ?? reviewReply.text).trim();

          if (verdict !== "approve") {
            if (attempt + 1 < MAX_ATTEMPTS) {
              reworkCount += 1;
              feedback = `Reviewer requested changes:\n${reviewNotes}`;
              continue;
            }
            throw new PipelineError(`Reviewer Agent did not approve the change after rework:\n${reviewNotes.slice(0, 1500)}`);
          }

          // ============================================================
          // COMMIT + PUSH, then open the real PR + approval card
          // ============================================================
          const commitMessage = `${task.title}\n\n${devSummary || "Automated change by Prompt Master Developer Agent."}\n\nTask: ${task.id}`;
          const { commitSha, filesChanged } = await sandbox.commitAndPush(commitMessage);

          const modelCostUsd = Number(modelCalls.reduce((s, c) => s + c.costUsd, 0).toFixed(5));
          const qaLine = qaSummaryLine(qa.status);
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
              `- **QA Agent:** ${qaAgent.name}`,
              `- **Reviewer:** ${reviewerAgent.name} (verdict: approve)`,
              `- **Commit:** ${commitSha}`,
              `- **Rework rounds:** ${reworkCount}`,
              `- **Sandbox run:** ${sandbox.runId} (${sandbox.mode})`,
              "",
              `#### Quality gate`,
              qaReport,
              "",
              qaLine,
              "",
              `#### Summary`,
              devSummary || "(no summary provided)",
              "",
              `#### Files changed (${filesChanged.length})`,
              ...filesChanged.map((f) => `- \`${f}\``),
              "",
              `#### Review notes`,
              reviewNotes,
              "",
              `<sub>Evidence IDs: ${verifiedEvidenceIds.join(", ")}</sub>`,
            ].join("\n"),
            risk,
            evidenceIds: verifiedEvidenceIds,
            diffSummary: (devSummary || reviewNotes).slice(0, 320),
            qualitySummary: qaLine,
            costUsd: modelCostUsd,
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
            commitSha,
            filesChanged,
            qualityGateStatus: qa.status as TaskQualityGateStatusJson,
            evidenceIds: verifiedEvidenceIds,
            reworkCount,
            modelCostUsd,
          };
        }

        throw new PipelineError("3-agent pipeline exhausted its attempts without opening a PR.");
      }
    );

    return {
      runId,
      taskId: task.id,
      branchName,
      sandboxMode: mode,
      ...result,
    };
  } catch (err) {
    const retryable =
      err instanceof PipelineError
        ? err.retryable
        : isAIGatewayError(err)
        ? err.code === "PROVIDER_CALL_FAILED"
        : true;
    const message = (err as Error).message;
    // Return the task to the backlog so the owner can fix the cause and re-dispatch.
    await tenant.projectTasks
      .update(task.id, {
        kanbanStage: "backlog",
        ...(lastQaStatus ? { qualityGateStatus: lastQaStatus } : {}),
      })
      .catch(() => {});
    await tenant.auditLogs
      .insert({
        actor: input.triggeredBy,
        action: "TASK_PIPELINE_FAILED",
        target: task.id,
        metadata: { error: message.slice(0, 1000), retryable },
      })
      .catch(() => {});
    if (err instanceof PipelineError) throw err;
    throw new PipelineError(message, retryable);
  }
}
