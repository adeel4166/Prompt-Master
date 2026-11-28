import crypto from "crypto";
import { composeAgentSystemPrompt, executeModelCall } from "./ai-gateway";
import { withWorkspaceScope } from "./tenant-db";
import type { GoldenTaskRunDetail, PromptConfig5Layer, ProposedPromptPatchJson } from "./schema";

/** Per-task judged detail (stored in golden_task_runs.details_json; superset of GoldenTaskRunDetail). */
export interface GoldenTaskJudgedDetail extends GoldenTaskRunDetail {
  baselineScore: number;
  candidateScore: number;
  baselineCriteria: { criterion: string; met: boolean; reason: string }[];
  candidateCriteria: { criterion: string; met: boolean; reason: string }[];
}

export interface GoldenGateResult {
  runId: string;
  baselineScore: number;
  candidateScore: number;
  regressionPct: number;
  passed: boolean;
  blockedByRegressionGuard: boolean;
  details: GoldenTaskJudgedDetail[];
}

/** A golden task counts as "pass" when at least this share of its expected criteria are met. */
const TASK_PASS_THRESHOLD = 70;
const MAX_SUITE_SIZE = Math.max(1, Number(process.env.GOLDEN_SUITE_MAX_TASKS || "10"));

/** Applies a training patch (prompt/SOP/boundaries/KPIs only — never model weights) to a prompt config. */
export function applyPromptPatch(base: PromptConfig5Layer, patch: ProposedPromptPatchJson): PromptConfig5Layer {
  return {
    ...base,
    layer4Boundaries: Array.from(
      new Set([...base.layer4Boundaries, ...(patch.addedBoundaries ?? patch.proposedChanges.slice(0, 2))])
    ),
    layer3JobAndKpis: {
      ...base.layer3JobAndKpis,
      kpis: Array.from(new Set([...base.layer3JobAndKpis.kpis, ...(patch.addedKpis ?? [])])),
    },
  };
}

function extractJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const candidate = fenced ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("no JSON object found");
  return JSON.parse(candidate.slice(start, end + 1));
}

async function judgeOutput(args: {
  workspaceId: string;
  agentId: string;
  departmentId: string;
  model: string;
  taskTitle: string;
  taskPrompt: string;
  criteria: string[];
  output: string;
}): Promise<{ score: number; criteria: { criterion: string; met: boolean; reason: string }[] }> {
  const judge = await executeModelCall({
    workspaceId: args.workspaceId,
    agentId: args.agentId,
    departmentId: args.departmentId,
    actor: "Golden Tasks Gatekeeper (LLM judge)",
    model: args.model,
    preferredAuth: "auto",
    skipSkillIndex: true,
    maxTokens: 1500,
    systemPrompt:
      'You are a strict, impartial evaluator. For each expected criterion decide whether the RESPONSE fully satisfies it. Reply ONLY with JSON: {"criteria":[{"criterion":"<verbatim>","met":true|false,"reason":"<short>"}]} with one entry per criterion, in order.',
    userMessage: [
      `Golden task: ${args.taskTitle}`,
      `Task prompt given to the agent:\n${args.taskPrompt}`,
      `Expected criteria:\n${args.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}`,
      `RESPONSE to evaluate:\n<<<\n${args.output.slice(0, 20_000)}\n>>>`,
    ].join("\n\n"),
  });

  let parsed: { criteria?: { criterion?: string; met?: unknown; reason?: string }[] };
  try {
    parsed = extractJsonObject(judge.text) as typeof parsed;
  } catch (err) {
    throw new Error(
      `LLM judge returned unparseable output for golden task "${args.taskTitle}" (${(err as Error).message}). No score recorded.`
    );
  }
  const verdicts = Array.isArray(parsed.criteria) ? parsed.criteria : [];
  if (verdicts.length !== args.criteria.length) {
    throw new Error(
      `LLM judge graded ${verdicts.length} of ${args.criteria.length} criteria for golden task "${args.taskTitle}". No score recorded.`
    );
  }
  const criteria = args.criteria.map((c, i) => ({
    criterion: c,
    met: verdicts[i]?.met === true,
    reason: String(verdicts[i]?.reason ?? "").slice(0, 300),
  }));
  const score = Number(((criteria.filter((c) => c.met).length / criteria.length) * 100).toFixed(1));
  return { score, criteria };
}

/**
 * Golden Tasks Gatekeeper (Phase 3):
 * Runs each role-specific golden task prompt through the agent's model twice — once with the
 * baseline (current) prompt config and once with the candidate (patched) config — then grades both
 * outputs with an LLM-judge call against the task's expected criteria. Scores are the weighted share
 * of criteria met. HARD SAFETY RULE: if candidate_score drops by MORE than 10% vs baseline_score,
 * the update is BLOCKED. Throws if there are no golden tasks or any model/judge call fails.
 */
export async function runGoldenTasksGatekeeper(input: {
  workspaceId: string;
  agentId: string;
  versionId?: string | null;
  candidatePromptConfig: PromptConfig5Layer;
  baselinePromptConfig?: PromptConfig5Layer;
}): Promise<GoldenGateResult> {
  const tenant = withWorkspaceScope(input.workspaceId);
  const [agent, tasks] = await Promise.all([
    tenant.agents.getById(input.agentId),
    tenant.goldenTasks.list(),
  ]);
  if (!agent) throw new Error(`Agent "${input.agentId}" not found.`);

  const roleTasks = tasks.filter(
    (t) =>
      agent.role.toLowerCase().includes(t.role.toLowerCase()) ||
      t.role.toLowerCase().includes(agent.role.toLowerCase())
  );
  const activeSuite = (roleTasks.length > 0 ? roleTasks : tasks)
    .filter((t) => t.promptInput.trim() && t.expectedCriteriaJson.length > 0)
    .slice(0, MAX_SUITE_SIZE);
  if (activeSuite.length === 0) {
    throw new Error(
      `No golden tasks with a prompt and expected criteria exist for role "${agent.role}". Add golden tasks before running the regression gate.`
    );
  }

  const baselineCfg = input.baselinePromptConfig ?? agent.promptConfig5Layer;
  const baselineSystem = composeAgentSystemPrompt(baselineCfg);
  const candidateSystem = composeAgentSystemPrompt(input.candidatePromptConfig);

  const runAgent = (systemPrompt: string, label: string, prompt: string) =>
    executeModelCall({
      workspaceId: input.workspaceId,
      agentId: agent.id,
      departmentId: agent.departmentId,
      actor: `Golden Tasks Gatekeeper (${label})`,
      model: agent.model,
      preferredAuth: agent.credentialSource,
      skipSkillIndex: true,
      maxTokens: 2048,
      systemPrompt,
      userMessage: prompt,
    });

  const details: GoldenTaskJudgedDetail[] = [];
  for (const gt of activeSuite) {
    const [baseOut, candOut] = await Promise.all([
      runAgent(baselineSystem, "baseline", gt.promptInput),
      runAgent(candidateSystem, "candidate", gt.promptInput),
    ]);
    const judgeArgs = {
      workspaceId: input.workspaceId,
      agentId: agent.id,
      departmentId: agent.departmentId,
      model: agent.model,
      taskTitle: gt.title,
      taskPrompt: gt.promptInput,
      criteria: gt.expectedCriteriaJson,
    };
    const [baseJudge, candJudge] = await Promise.all([
      judgeOutput({ ...judgeArgs, output: baseOut.text }),
      judgeOutput({ ...judgeArgs, output: candOut.text }),
    ]);
    details.push({
      taskId: gt.id,
      title: gt.title,
      weight: gt.weight,
      before: baseJudge.score >= TASK_PASS_THRESHOLD ? "pass" : "fail",
      after: candJudge.score >= TASK_PASS_THRESHOLD ? "pass" : "fail",
      baselineScore: baseJudge.score,
      candidateScore: candJudge.score,
      baselineCriteria: baseJudge.criteria,
      candidateCriteria: candJudge.criteria,
    });
  }

  const weightOf = (d: GoldenTaskJudgedDetail) => (d.weight > 0 ? d.weight : 1);
  const totalWeight = details.reduce((s, d) => s + weightOf(d), 0);
  const weighted = (pick: (d: GoldenTaskJudgedDetail) => number) =>
    Number((details.reduce((s, d) => s + pick(d) * weightOf(d), 0) / totalWeight).toFixed(1));
  const baselineScore = weighted((d) => d.baselineScore);
  const candidateScore = weighted((d) => d.candidateScore);

  const regressionPct =
    baselineScore > 0
      ? Number((((baselineScore - candidateScore) / baselineScore) * 100).toFixed(2))
      : 0;

  // HARD SAFETY RULE: block if candidate_score drops by > 10% vs baseline_score
  const blockedByRegressionGuard = regressionPct > 10;
  const passed = !blockedByRegressionGuard;

  const run = await tenant.goldenTaskRuns.insert({
    agentId: agent.id,
    versionId: input.versionId ?? null,
    baselineScore,
    candidateScore,
    passed,
    detailsJson: details,
  });

  return {
    runId: run.id,
    baselineScore,
    candidateScore,
    regressionPct,
    passed,
    blockedByRegressionGuard,
    details,
  };
}

/**
 * Safely approves a training proposal after running the Golden Tasks Gatekeeper.
 * Blocks automatically if regression > 10%; otherwise creates an immutable `agent_versions` snapshot
 * and applies the prompt/SOP patch (never modifies model weights).
 */
export async function approveTrainingProposal(input: {
  workspaceId: string;
  proposalId: string;
  actor: string;
}) {
  const tenant = withWorkspaceScope(input.workspaceId);
  const proposal = await tenant.trainingProposals.getById(input.proposalId);
  if (!proposal) throw new Error(`Training proposal "${input.proposalId}" not found.`);

  if (proposal.status !== "pending") {
    throw new Error(`Training proposal "${proposal.id}" is already ${proposal.status}.`);
  }

  const agent = await tenant.agents.getById(proposal.agentId);
  if (!agent) throw new Error(`Agent "${proposal.agentId}" not found.`);

  const patch = proposal.proposedPromptPatchJson;
  const nextPromptConfig = applyPromptPatch(agent.promptConfig5Layer, patch);
  const gate = await runGoldenTasksGatekeeper({
    workspaceId: input.workspaceId,
    agentId: agent.id,
    baselinePromptConfig: agent.promptConfig5Layer,
    candidatePromptConfig: nextPromptConfig,
  });

  if (gate.blockedByRegressionGuard) {
    await tenant.trainingProposals.update(proposal.id, {
      status: "rejected",
      beforeScore: gate.baselineScore,
      afterScore: gate.candidateScore,
      proposedPromptPatchJson: { ...patch, regressionBlocked: true },
    });
    await tenant.alerts.insert({
      agentId: agent.id,
      severity: "critical",
      category: "quality_failure",
      title: `Training Blocked (>10% Regression): ${agent.name}`,
      description: `Candidate score (${gate.candidateScore}) dropped ${gate.regressionPct}% below baseline (${gate.baselineScore}). Rollout automatically blocked by Golden Tasks Gatekeeper.`,
      resolved: false,
    });
    await tenant.auditLogs.insert({
      actor: "Golden Tasks Gatekeeper",
      action: "TRAINING_BLOCKED_REGRESSION_GT_10PCT",
      target: `${proposal.id} (${agent.name})`,
      metadata: {
        baselineScore: gate.baselineScore,
        candidateScore: gate.candidateScore,
        regressionPct: gate.regressionPct,
      },
    });
    return {
      approved: false,
      blocked: true,
      reason: `Blocked by Golden Tasks Gatekeeper: candidate score dropped ${gate.regressionPct}% (>10% limit).`,
      gate,
    };
  }

  // Apply prompt/SOP/boundary patch (never model weights) & snapshot immutable agent_versions row
  const versionId = crypto.randomUUID();
  await tenant.agentVersions.create({
    id: versionId,
    agentId: agent.id,
    version: patch.versionTo,
    summary: proposal.diffSummary,
    score: Math.round(gate.candidateScore),
    snapshotJson: { model: agent.model, promptConfig5Layer: nextPromptConfig },
    active: true,
  });

  await tenant.agents.update(agent.id, {
    score: Math.round(gate.candidateScore),
    status: agent.status === "stuck" ? "working" : agent.status,
    promptConfig5Layer: nextPromptConfig,
  });

  await tenant.trainingProposals.update(proposal.id, {
    status: "approved",
    beforeScore: gate.baselineScore,
    afterScore: gate.candidateScore,
    proposedPromptPatchJson: {
      ...patch,
      goldenTasks: gate.details.map((d) => ({ name: d.title, before: d.before, after: d.after })),
    },
  });

  if (proposal.approvalId) {
    await tenant.approvals.updateStatus(proposal.approvalId, "approved").catch(() => {});
  }

  await tenant.auditLogs.insert({
    actor: input.actor,
    action: "TRAINING_APPROVED_VERSION_APPLIED",
    target: `${agent.name} -> ${patch.versionTo}`,
    metadata: {
      proposalId: proposal.id,
      versionId,
      baselineScore: gate.baselineScore,
      candidateScore: gate.candidateScore,
    },
  });

  return { approved: true, blocked: false, versionId, version: patch.versionTo, gate };
}

/**
 * 1-Click Rollback to a prior immutable `agent_versions` snapshot with audit_logs tracking.
 */
export async function rollbackTrainingOrVersion(input: {
  workspaceId: string;
  agentId?: string;
  proposalId?: string;
  targetVersion?: string;
  actor: string;
}) {
  const tenant = withWorkspaceScope(input.workspaceId);
  let agentId = input.agentId;
  let targetVersion = input.targetVersion;

  if (input.proposalId) {
    const prop = await tenant.trainingProposals.getById(input.proposalId);
    if (!prop) throw new Error(`Training proposal "${input.proposalId}" not found.`);
    agentId = prop.agentId;
    targetVersion = targetVersion || prop.proposedPromptPatchJson.versionFrom;
    await tenant.trainingProposals.update(prop.id, { status: "rolled_back" });
  }

  if (!agentId || !targetVersion) {
    throw new Error("agentId and targetVersion (or proposalId) are required for rollback.");
  }

  const activated = await tenant.agentVersions.activateVersion(agentId, targetVersion);
  if (!activated) {
    throw new Error(`Version "${targetVersion}" not found for agent "${agentId}".`);
  }

  await tenant.agents.update(agentId, {
    model: activated.snapshotJson.model,
    promptConfig5Layer: activated.snapshotJson.promptConfig5Layer,
    score: activated.score,
  });

  await tenant.auditLogs.insert({
    actor: input.actor,
    action: "AGENT_VERSION_ROLLED_BACK",
    target: `${agentId} -> ${targetVersion}`,
    metadata: { proposalId: input.proposalId, restoredVersionId: activated.id },
  });

  return { ok: true, agentId, version: targetVersion };
}
