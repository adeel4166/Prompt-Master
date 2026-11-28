import crypto from "crypto";
import { notifyApprovalCreated } from "./discord-notifier";
import { withWorkspaceScope } from "./tenant-db";
import type { AgentLevel } from "@/lib/types";

export interface HrEvalSummary {
  agentId: string;
  agentName: string;
  previousLevel: AgentLevel;
  nextLevel: AgentLevel;
  /** Null when there was not enough real activity to score the agent (score/level left unchanged). */
  score: number | null;
  /** Each metric is null when there is no underlying data to measure it. */
  acceptedRate: number | null;
  reworkRate: number | null;
  verifiedClaimRate: number | null;
  avgTokensPerTask: number | null;
  stuckMinutes: number;
  needsTraining: boolean;
  insufficientData: boolean;
  dataPoints: {
    tasks: number;
    decidedPrs: number;
    completedTasks: number;
    executedTasks: number;
    usageCalls: number;
    goldenRun: boolean;
  };
  recommendations: string[];
  proposalCreatedId?: string;
}

function nextAgentLevel(current: AgentLevel, acceptedRate: number | null, score: number): AgentLevel {
  // Promotions require a measured acceptance rate; demotions can use the score alone.
  if (acceptedRate !== null && acceptedRate >= 0.85 && score >= 88) {
    if (current === "Junior") return "Senior";
    if (current === "Senior" && score >= 93) return "Lead";
  }
  if ((acceptedRate !== null && acceptedRate < 0.65) || score < 65) {
    if (current === "Lead") return "Senior";
    if (current === "Senior") return "Junior";
  }
  return current;
}

const round2 = (n: number) => Number(n.toFixed(2));

/**
 * HR Agent Evaluator (Phase 3):
 * Grades every agent using ONLY real recorded metrics — no defaults are invented:
 * - accepted_rate: approved / (approved + rejected) GitHub-PR approval cards for the agent
 * - rework_rate: project_tasks.rework_count per assigned task
 * - verified_claim_rate: share of completed / in-review tasks carrying sandbox evidence_ids
 * - avg_tokens_per_task: usage_logs tokens / distinct tasks the agent ran in a sandbox
 * - stuck_minutes: minutes since the agent's last recorded activity while in status "stuck"
 * - golden_task_runs: latest LLM-judged candidate score
 * The score is the weighted mean of the components that have data. Agents with no measurable
 * activity are reported as `insufficientData` and their score/level are not changed.
 */
export async function runHrEvaluationSweep(
  workspaceId: string,
  actor: string,
  targetAgentId?: string
): Promise<HrEvalSummary[]> {
  const tenant = withWorkspaceScope(workspaceId);
  const [allAgents, tasks, usageLogs, goldenRuns, existingProposals, approvals, sandboxRuns] = await Promise.all([
    tenant.agents.list(),
    tenant.projectTasks.list(),
    tenant.usageLogs.list(),
    tenant.goldenTaskRuns.list(),
    tenant.trainingProposals.list(),
    tenant.approvals.list(),
    tenant.sandboxRuns.list(1000),
  ]);

  const candidates = targetAgentId ? allAgents.filter((a) => a.id === targetAgentId) : allAgents;
  if (targetAgentId && candidates.length === 0) {
    throw new Error(`Agent "${targetAgentId}" not found.`);
  }

  const summaries: HrEvalSummary[] = [];

  for (const agent of candidates) {
    const agentTasks = tasks.filter((t) => t.assignedAgentId === agent.id);
    const completed = agentTasks.filter((t) => t.kanbanStage === "done" || t.kanbanStage === "in_review");
    const totalReworks = agentTasks.reduce((s, t) => s + (t.reworkCount || 0), 0);
    const evidenceBacked = completed.filter((t) => (t.evidenceIds?.length ?? 0) > 0).length;

    const prDecisions = approvals.filter(
      (a) =>
        a.agentId === agent.id &&
        a.source?.system === "GitHub PR" &&
        (a.status === "approved" || a.status === "rejected")
    );
    const approvedPrs = prDecisions.filter((a) => a.status === "approved").length;

    const acceptedRate = prDecisions.length > 0 ? round2(approvedPrs / prDecisions.length) : null;
    const reworkRate = agentTasks.length > 0 ? round2(totalReworks / agentTasks.length) : null;
    const verifiedClaimRate = completed.length > 0 ? round2(evidenceBacked / completed.length) : null;

    const agentUsage = usageLogs.filter((u) => u.agentId === agent.id);
    const totalTokens = agentUsage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0);
    const executedTaskIds = new Set(sandboxRuns.filter((r) => r.agentId === agent.id).map((r) => r.taskId));
    const avgTokensPerTask = executedTaskIds.size > 0 ? Math.round(totalTokens / executedTaskIds.size) : null;

    let stuckMinutes = 0;
    if (agent.status === "stuck") {
      const lastActivity = Math.max(
        0,
        ...agentUsage.map((u) => new Date(u.createdAt).getTime()),
        ...agentTasks.map((t) => new Date(t.updatedAt).getTime())
      );
      if (lastActivity > 0) stuckMinutes = Math.max(0, Math.round((Date.now() - lastActivity) / 60_000));
    }

    const latestGolden = goldenRuns.find((g) => g.agentId === agent.id);
    const goldenComponent = latestGolden ? latestGolden.candidateScore / 100 : null;

    const components: { value: number | null; weight: number }[] = [
      { value: acceptedRate, weight: 40 },
      { value: verifiedClaimRate, weight: 25 },
      { value: reworkRate === null ? null : Math.max(0, 1 - reworkRate), weight: 15 },
      { value: goldenComponent, weight: 20 },
    ];
    const measured = components.filter((c) => c.value !== null) as { value: number; weight: number }[];
    const insufficientData = measured.length === 0;

    const dataPoints = {
      tasks: agentTasks.length,
      decidedPrs: prDecisions.length,
      completedTasks: completed.length,
      executedTasks: executedTaskIds.size,
      usageCalls: agentUsage.length,
      goldenRun: Boolean(latestGolden),
    };

    if (insufficientData) {
      summaries.push({
        agentId: agent.id,
        agentName: agent.name,
        previousLevel: agent.level,
        nextLevel: agent.level,
        score: null,
        acceptedRate,
        reworkRate,
        verifiedClaimRate,
        avgTokensPerTask,
        stuckMinutes,
        needsTraining: false,
        insufficientData: true,
        dataPoints,
        recommendations: [
          "Not enough recorded activity to evaluate (no assigned tasks, decided PRs, or golden task runs). Score and level unchanged.",
        ],
      });
      continue;
    }

    const weightSum = measured.reduce((s, c) => s + c.weight, 0);
    const baseScore = (measured.reduce((s, c) => s + c.value * c.weight, 0) / weightSum) * 100;
    const computedScore = Math.max(0, Math.min(100, Math.round(baseScore - (stuckMinutes > 0 ? 10 : 0))));

    const needsTraining =
      computedScore < 80 || (reworkRate !== null && reworkRate > 0.25) || agent.status === "stuck";
    const recommendations: string[] = [];
    if (reworkRate !== null && reworkRate > 0.2) {
      recommendations.push("Add pre-PR self-check step to Layer 4 Boundaries to reduce QA rework.");
    }
    if (verifiedClaimRate !== null && verifiedClaimRate < 0.9) {
      recommendations.push("Require explicit sandbox evidence_id citations on every diff claim.");
    }
    if (acceptedRate !== null && acceptedRate < 0.65) {
      recommendations.push("Review rejected PRs and add the owner's rejection reasons to the agent's SOPs.");
    }
    if (agent.status === "stuck") {
      recommendations.push("Cap retry loops at 2 attempts and escalate to Human Questions Inbox.");
    }
    if (recommendations.length === 0) {
      recommendations.push("Maintaining strong brief alignment; ready for higher-complexity tasks.");
    }
    const unmeasured = [
      acceptedRate === null ? "accepted rate (no decided PRs)" : null,
      verifiedClaimRate === null ? "verified-claim rate (no completed tasks)" : null,
      reworkRate === null ? "rework rate (no assigned tasks)" : null,
      goldenComponent === null ? "golden tasks (no runs)" : null,
      avgTokensPerTask === null ? "tokens per task (no sandbox runs)" : null,
    ].filter(Boolean);
    const evaluationNotes = unmeasured.length
      ? [`Not measured (stored as 0): ${unmeasured.join(", ")}.`]
      : [];

    const nextLevel = nextAgentLevel(agent.level, acceptedRate, computedScore);
    await tenant.agents.update(agent.id, { score: computedScore, level: nextLevel });

    // hr_evaluations columns are NOT NULL; unmeasured metrics are stored as 0 and called out in recommendations.
    await tenant.hrEvaluations.insert({
      agentId: agent.id,
      score: computedScore,
      acceptedRate: acceptedRate ?? 0,
      reworkRate: reworkRate ?? 0,
      verifiedClaimRate: verifiedClaimRate ?? 0,
      avgTokensPerTask: avgTokensPerTask ?? 0,
      stuckMinutes,
      needsTraining,
      recommendationsJson: [...recommendations, ...evaluationNotes],
    });

    let proposalCreatedId: string | undefined;
    const hasPendingProposal = existingProposals.some(
      (p) => p.agentId === agent.id && p.status === "pending"
    );

    if (needsTraining && !hasPendingProposal) {
      const proposalId = `TRN-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const approvalId = `APR-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const versions = await tenant.agentVersions.listByAgent(agent.id);
      const activeVer = versions.find((v) => v.active)?.version ?? "v1.0.0";
      const nextMinor = (() => {
        const m = activeVer.match(/^v(\d+)\.(\d+)\.(\d+)$/);
        return m ? `v${m[1]}.${Number(m[2]) + 1}.0` : "v1.1.0";
      })();

      const whyParts = [
        `HR score ${computedScore}/100`,
        reworkRate !== null ? `rework ${(reworkRate * 100).toFixed(0)}%` : null,
        acceptedRate !== null ? `PR acceptance ${(acceptedRate * 100).toFixed(0)}%` : null,
        agent.status === "stuck" ? `stuck ${stuckMinutes}m` : null,
      ].filter(Boolean);

      await tenant.approvals.create({
        id: approvalId,
        agentId: agent.id,
        departmentId: agent.departmentId,
        title: `Approve HR Training (${nextMinor}) for ${agent.name}`,
        risk: "yellow",
        status: "pending",
        payload: {
          what: `Apply prompt/SOP training patch ${activeVer} -> ${nextMinor} for ${agent.name}.`,
          why: `${whyParts.join(", ")}.`,
          benefit: "Targets the measured weaknesses above; the effect is verified by the Golden Tasks gate before rollout.",
          riskDetail: "Gated by Golden Tasks regression check (blocked automatically if score drops >10%).",
          cost: "Golden task evaluation model calls on approval (billed to the agent's provider).",
        },
        source: {
          system: "FinOps Policy",
          reference: proposalId,
          href: "/app/training",
          evidence: recommendations,
          channel: "Dashboard",
        },
        twoFactorVerified: false,
        expiresAt: new Date(Date.now() + 72 * 3_600_000),
      });

      await tenant.trainingProposals.create({
        id: proposalId,
        agentId: agent.id,
        proposedBy: "hr_agent",
        reason: `Automated HR evaluation flagged ${agent.name} at ${computedScore}/100.`,
        diffSummary: `HR Coaching Patch (${activeVer} -> ${nextMinor})`,
        proposedPromptPatchJson: {
          versionFrom: activeVer,
          versionTo: nextMinor,
          proposedChanges: recommendations,
          addedBoundaries: recommendations.slice(0, 2),
        },
        beforeScore: computedScore,
        // No projected improvement is invented: the real after-score is set by the Golden Tasks gate on approval.
        afterScore: computedScore,
        status: "pending",
        approvalId,
      });

      await notifyApprovalCreated({
        workspaceId,
        approvalId,
        title: `HR Training Patch (${nextMinor}) for ${agent.name}`,
        risk: "yellow",
        what: `Prompt/SOP patch ${activeVer} -> ${nextMinor}`,
        why: recommendations.join(" "),
        evidenceCount: recommendations.length,
      }).catch(() => {});

      proposalCreatedId = proposalId;
    }

    summaries.push({
      agentId: agent.id,
      agentName: agent.name,
      previousLevel: agent.level,
      nextLevel,
      score: computedScore,
      acceptedRate,
      reworkRate,
      verifiedClaimRate,
      avgTokensPerTask,
      stuckMinutes,
      needsTraining,
      insufficientData: false,
      dataPoints,
      recommendations,
      proposalCreatedId,
    });
  }

  await tenant.auditLogs.insert({
    actor,
    action: "HR_EVALUATION_SWEEP_COMPLETED",
    target: `${summaries.length} agent(s)`,
    metadata: {
      flaggedCount: summaries.filter((s) => s.needsTraining).length,
      insufficientDataCount: summaries.filter((s) => s.insufficientData).length,
      proposalsCreated: summaries.filter((s) => Boolean(s.proposalCreatedId)).length,
    },
  });

  return summaries;
}
