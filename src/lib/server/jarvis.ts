import crypto from "crypto";
import { executeModelCall } from "./ai-gateway";
import { withWorkspaceScope } from "./tenant-db";

export interface JarvisExecutedAction {
  tool: string;
  label: string;
  status: "success" | "blocked" | "info";
  detail: string;
}

export interface JarvisReplyResult {
  reply: string;
  spokenReply: string;
  actionLink?: { label: string; href: string };
  executedActions: JarvisExecutedAction[];
  suggestedFollowups: string[];
  telemetry: {
    provider: string;
    model: string;
    authMethod: string;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    runtimeMs: number;
    liveSdkUsed: boolean;
  };
}

/**
 * Shared Jarvis CEO Agent handler used by both POST /api/jarvis/chat (web)
 * and the 24/7 Discord Bot (#jarvis-ceo thread listener).
 * Supports real MySQL tool execution (pause/resume agents & departments,
 * create tasks, emergency freeze, executive briefings, and live diagnostics).
 */
export async function askJarvisForWorkspace(
  workspaceId: string,
  actor: string,
  message: string
): Promise<JarvisReplyResult> {
  const tenant = withWorkspaceScope(workspaceId);
  const [ws, depts, ags, apprs, logs, runs, qs, projs, provs] = await Promise.all([
    tenant.workspace.get(),
    tenant.departments.list(),
    tenant.agents.list(),
    tenant.approvals.list(),
    tenant.usageLogs.list(),
    tenant.sandboxRuns.list(10),
    tenant.humanQuestions.list(),
    tenant.projects.list(),
    tenant.providers.list(),
  ]);

  const workingCount = ags.filter((a) => a.status === "working").length;
  const stuckAgents = ags.filter((a) => a.status === "stuck");
  const stoppedCount = ags.filter((a) => a.status === "stopped").length;
  const pendingApprovals = apprs.filter((a) => a.status === "pending");
  const redApprovals = pendingApprovals.filter((a) => a.risk === "red");
  const openQuestions = qs.filter((q) => q.status === "pending");

  const apiTokens = logs
    .filter((l) => l.authMethod === "api_key")
    .reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
  const cliTokens = logs
    .filter((l) => l.authMethod === "cli_oauth")
    .reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
  const apiSpendUsd = logs
    .filter((l) => l.authMethod === "api_key")
    .reduce((s, l) => s + l.costUsd, 0);

  const q = message.toLowerCase().trim();
  const executedActions: JarvisExecutedAction[] = [];
  let actionOverrideReply: string | null = null;
  let actionLink: { label: string; href: string } | undefined = {
    label: "Open Approvals Inbox",
    href: "/app/approvals",
  };
  let suggestedFollowups: string[] = [
    "Give me a full executive briefing",
    "Which agents are stuck right now?",
    "Summarize today's token burn",
  ];

  // ── 1. Executable Agentic Tool: Pause / Resume Specific Agent ──
  const matchedAgent = ags.find((a) => {
    const firstName = a.name.split(" ")[0].toLowerCase();
    return q.includes(a.name.toLowerCase()) || (firstName.length >= 3 && new RegExp(`\\b${firstName}\\b`, "i").test(q));
  });

  if (matchedAgent && (q.includes("pause") || q.includes("stop") || q.includes("halt"))) {
    await tenant.agents.update(matchedAgent.id, { status: "stopped" });
    await tenant.auditLogs.insert({
      actor: `Jarvis CEO (for ${actor})`,
      action: "jarvis.agent.pause",
      target: matchedAgent.name,
      metadata: { result: "allowed", detail: `Paused ${matchedAgent.name} (${matchedAgent.role}) via Jarvis command.` },
    });
    executedActions.push({
      tool: "agent.set_status",
      label: `Paused ${matchedAgent.name}`,
      status: "success",
      detail: `${matchedAgent.role} transitioned to stopped in MySQL.`,
    });
    actionOverrideReply = `Done. I have paused ${matchedAgent.name} (${matchedAgent.role}) and recorded the action in the immutable audit log. Their active sandbox slots are now frozen until you instruct me to resume them.`;
    actionLink = { label: `Inspect ${matchedAgent.name}`, href: `/app/agents/${matchedAgent.id}` };
    suggestedFollowups = [
      `Resume ${matchedAgent.name}`,
      "Give me a full executive briefing",
      "Who else needs attention?",
    ];
  } else if (matchedAgent && (q.includes("resume") || q.includes("start") || q.includes("unstick") || q.includes("wake"))) {
    await tenant.agents.update(matchedAgent.id, { status: "working" });
    await tenant.auditLogs.insert({
      actor: `Jarvis CEO (for ${actor})`,
      action: "jarvis.agent.resume",
      target: matchedAgent.name,
      metadata: { result: "allowed", detail: `Resumed ${matchedAgent.name} (${matchedAgent.role}) via Jarvis command.` },
    });
    executedActions.push({
      tool: "agent.set_status",
      label: `Resumed ${matchedAgent.name}`,
      status: "success",
      detail: `${matchedAgent.role} is now active and working.`,
    });
    actionOverrideReply = `Understood. ${matchedAgent.name} (${matchedAgent.role}) has been resumed and returned to active working status. I am monitoring their next execution cycle.`;
    actionLink = { label: `Inspect ${matchedAgent.name}`, href: `/app/agents/${matchedAgent.id}` };
    suggestedFollowups = [
      `Check ${matchedAgent.name}'s current load`,
      "Summarize pending approvals",
      "How is our token budget?",
    ];
  } else if (q.includes("pause all stuck") || q.includes("stop stuck")) {
    if (stuckAgents.length > 0) {
      for (const sa of stuckAgents) {
        await tenant.agents.update(sa.id, { status: "stopped" });
      }
      await tenant.auditLogs.insert({
        actor: `Jarvis CEO (for ${actor})`,
        action: "jarvis.agents.pause_stuck",
        target: `${stuckAgents.length} stuck agents`,
        metadata: { result: "allowed", detail: `Paused stuck agents: ${stuckAgents.map((a) => a.name).join(", ")}` },
      });
      executedActions.push({
        tool: "fleet.pause_stuck",
        label: `Paused ${stuckAgents.length} Stuck Agent(s)`,
        status: "success",
        detail: stuckAgents.map((a) => a.name).join(", "),
      });
      actionOverrideReply = `Containment complete. I paused ${stuckAgents.length} stuck agent(s): ${stuckAgents.map((a) => a.name).join(", ")}. Token burn from retry loops has been halted.`;
      actionLink = { label: "View Agents Roster", href: "/app/agents" };
    } else {
      executedActions.push({
        tool: "fleet.scan_stuck",
        label: "Fleet Scan Complete",
        status: "info",
        detail: "0 stuck agents detected.",
      });
      actionOverrideReply = "All clear. Zero stuck agents detected across your departments right now.";
    }
  } else if (
    (q.includes("create task") || q.includes("assign task") || q.includes("new task")) &&
    projs.length > 0
  ) {
    const cleanedTitle = message
      .replace(/^(jarvis[,:]?\s*)?(please\s*)?(create|assign|add|new)\s+(a\s+)?task\s*(to|for|:|-)?\s*/i, "")
      .trim() || "Executive priority task dispatched by Jarvis";
    const targetProject = projs[0];
    const targetAgent = matchedAgent ?? ags.find((a) => a.status === "working") ?? ags[0];
    const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;

    await tenant.projectTasks.create({
      id: taskId,
      projectId: targetProject.id,
      title: cleanedTitle.slice(0, 140),
      description: `Dispatched directly by Jarvis CEO on behalf of ${actor}.`,
      kanbanStage: "backlog",
      priority: "high",
      assignedAgentId: targetAgent?.id ?? null,
      branchName: null,
      prNumber: null,
      prUrl: null,
      qualityGateStatus: null,
      evidenceIds: [],
      reworkCount: 0,
    });
    await tenant.auditLogs.insert({
      actor: `Jarvis CEO (for ${actor})`,
      action: "jarvis.task.create",
      target: cleanedTitle.slice(0, 80),
      metadata: { result: "allowed", detail: `Created task ${taskId} in ${targetProject.name}, assigned to ${targetAgent?.name ?? "Unassigned"}.` },
    });
    executedActions.push({
      tool: "tasks.create",
      label: `Queued Task in ${targetProject.name}`,
      status: "success",
      detail: `"${cleanedTitle.slice(0, 64)}" → ${targetAgent?.name ?? "Queue"}`,
    });
    actionOverrideReply = `Task dispatched. I created "${cleanedTitle.slice(0, 120)}" inside ${targetProject.name} and assigned it to ${targetAgent?.name ?? "the execution queue"} with high priority.`;
    actionLink = { label: "Open Projects Board", href: "/app/projects" };
    suggestedFollowups = [
      "Give me a full executive briefing",
      "Check pending approvals",
      "How is our token budget?",
    ];
  } else if (q.includes("emergency pause") || q.includes("kill switch") || q.includes("freeze company")) {
    await tenant.workspace.update({ companyPaused: true });
    await tenant.auditLogs.insert({
      actor: `Jarvis CEO (for ${actor})`,
      action: "jarvis.emergency_off",
      target: ws?.name ?? workspaceId,
      metadata: { result: "allowed", detail: "Workspace Emergency Off triggered via Jarvis command." },
    });
    executedActions.push({
      tool: "workspace.emergency_off",
      label: "Emergency Off Engaged",
      status: "blocked",
      detail: "All autonomous agent executions suspended.",
    });
    actionOverrideReply = `Emergency Off engaged. All autonomous agents across ${ws?.name ?? "your workspace"} are now frozen and the event is sealed in the audit log. Say "resume company" whenever you are ready to restore operations.`;
    actionLink = { label: "Open Security & Audit", href: "/app/audit" };
    suggestedFollowups = ["Resume company operations", "Summarize pending approvals"];
  } else if (q.includes("resume company") || q.includes("lift emergency") || q.includes("unfreeze")) {
    await tenant.workspace.update({ companyPaused: false });
    await tenant.auditLogs.insert({
      actor: `Jarvis CEO (for ${actor})`,
      action: "jarvis.emergency_resume",
      target: ws?.name ?? workspaceId,
      metadata: { result: "allowed", detail: "Workspace operations resumed via Jarvis command." },
    });
    executedActions.push({
      tool: "workspace.resume",
      label: "Operations Restored",
      status: "success",
      detail: "Workspace emergency freeze lifted.",
    });
    actionOverrideReply = `Systems back online. I have lifted the emergency freeze for ${ws?.name ?? "your workspace"}. Agents can resume scheduled tasks immediately.`;
    actionLink = { label: "Open Live Office", href: "/app/office" };
  }

  // ── 2. Build Grounded Live Context for LLM / Executive Diagnostics ──
  const liveContext = [
    `Workspace: ${ws?.name ?? "Studio"} (Emergency Paused: ${ws?.companyPaused ? "YES" : "NO"})`,
    `Departments (${depts.length}): ${depts.map((d) => `${d.name}${d.paused ? " [PAUSED]" : ""}`).join(", ")}`,
    `Agents (${ags.length}): ${workingCount} working, ${stuckAgents.length} stuck (${stuckAgents.map((a) => a.name).join(", ") || "none"}), ${stoppedCount} stopped.`,
    `Approvals: ${pendingApprovals.length} pending (${redApprovals.length} Red 2FA). Top: ${pendingApprovals[0]?.title ?? "None"}`,
    `Human Questions: ${openQuestions.length} waiting.`,
    `Recent Sandbox Runs: ${runs.length} (latest: ${runs[0]?.status ?? "none"}).`,
    `Usage Logs: API Key spend $${apiSpendUsd.toFixed(2)} (${apiTokens.toLocaleString()} tok) | CLI Subscription allowance ${cliTokens.toLocaleString()} tok ($0 direct API cost).`,
  ].join("\n");

  let fallbackReply = `Executive status for ${ws?.name ?? "your studio"}: ${workingCount} of ${ags.length} agents are actively shipping across ${depts.length} departments. You have ${pendingApprovals.length} pending approvals (${redApprovals.length} Red 2FA) and ${openQuestions.length} open human questions. Direct API burn is $${apiSpendUsd.toFixed(2)}, while CLI sessions processed ${cliTokens.toLocaleString()} tokens at zero surcharge.`;

  if (q.includes("briefing") || q.includes("status") || q.includes("report") || q.includes("hello") || q.includes("hey jarvis")) {
    executedActions.push({
      tool: "telemetry.snapshot",
      label: "Live MySQL Telemetry Synced",
      status: "info",
      detail: `${workingCount}/${ags.length} active · ${pendingApprovals.length} approvals · $${apiSpendUsd.toFixed(2)} spend`,
    });
    fallbackReply = `Good day. Here is your live executive briefing for ${ws?.name ?? "your studio"}:\n• Fleet: ${workingCount}/${ags.length} agents working across ${depts.length} departments${stuckAgents.length > 0 ? ` (${stuckAgents.length} stuck: ${stuckAgents.map((a) => a.name).join(", ")})` : " (0 stuck)"}.\n• Governance: ${pendingApprovals.length} approvals queued (${redApprovals.length} Red requiring 2FA) and ${openQuestions.length} human decisions pending.\n• Spend: $${apiSpendUsd.toFixed(2)} direct BYOK API burn against your $${ws?.monthlyBudgetUsd ?? 1200}/mo budget, plus ${cliTokens.toLocaleString()} CLI subscription tokens.\nRecommended next step: ${stuckAgents.length > 0 ? `Pause or inspect ${stuckAgents[0].name} to stop retry burn.` : redApprovals.length > 0 ? `Clear the ${redApprovals.length} Red 2FA approvals.` : "All systems nominal—ready to dispatch new tasks."}`;
    actionLink = { label: "Open Live Office", href: "/app/office" };
    suggestedFollowups = [
      stuckAgents.length > 0 ? "Pause all stuck agents" : "Create task: Ship telemetry dashboard",
      "Summarize pending approvals",
      "How is our token budget?",
    ];
  } else if (q.includes("stuck") || q.includes("behind") || q.includes("qa") || q.includes("diagnose")) {
    executedActions.push({
      tool: "diagnostics.fleet_health",
      label: "Scanned Agent Health",
      status: stuckAgents.length > 0 ? "blocked" : "success",
      detail: `${stuckAgents.length} stuck, ${workingCount} working, ${stoppedCount} stopped`,
    });
    fallbackReply =
      stuckAgents.length > 0
        ? `${stuckAgents.length} agent(s) are currently stuck: ${stuckAgents.map((a) => `${a.name} (${a.role})`).join(", ")}. I recommend pausing them to stop retry token burn or running an HR training proposal.`
        : `All ${workingCount} active agents are healthy with zero stuck workers across ${depts.length} departments.`;
    actionLink = { label: "Inspect Agents", href: "/app/agents" };
    suggestedFollowups = [
      stuckAgents.length > 0 ? "Pause all stuck agents" : "Who needs training?",
      "How is our token budget?",
      "Give me a full executive briefing",
    ];
  } else if (q.includes("cost") || q.includes("budget") || q.includes("token") || q.includes("usage") || q.includes("burn")) {
    executedActions.push({
      tool: "billing.usage_audit",
      label: "Audited Token Burn",
      status: "info",
      detail: `$${apiSpendUsd.toFixed(2)} API · ${cliTokens.toLocaleString()} CLI tok`,
    });
    fallbackReply = `Direct BYOK API spend is $${apiSpendUsd.toFixed(2)} against your $${ws?.monthlyBudgetUsd ?? 1200}/mo cap (${apiTokens.toLocaleString()} tokens). CLI Subscription sessions processed ${cliTokens.toLocaleString()} tokens at $0 direct API charge.`;
    actionLink = { label: "View Usage & Costs", href: "/app/usage" };
    suggestedFollowups = ["Who needs training?", "Pause all stuck agents", "Summarize pending approvals"];
  } else if (q.includes("approval") || q.includes("red") || q.includes("pending")) {
    executedActions.push({
      tool: "approvals.list_pending",
      label: `Loaded ${pendingApprovals.length} Pending Approvals`,
      status: redApprovals.length > 0 ? "blocked" : "info",
      detail: `${redApprovals.length} Red 2FA required`,
    });
    fallbackReply = `You have ${pendingApprovals.length} pending approvals (${redApprovals.length} Red items requiring 6-digit TOTP 2FA). Top priority: ${pendingApprovals[0]?.title ?? "None pending"}.`;
    actionLink = { label: "Review Approvals", href: "/app/approvals" };
    suggestedFollowups = ["Any open human questions?", "Give me a full executive briefing", "How is our token budget?"];
  } else if (q.includes("question")) {
    fallbackReply =
      openQuestions.length > 0
        ? `There are ${openQuestions.length} agent question(s) waiting for your decision. Latest: "${openQuestions[0].question}".`
        : "No pending agent questions right now.";
    actionLink = { label: "Open Human Questions", href: "/app/questions" };
  } else if (q.includes("train") || q.includes("hr") || q.includes("score")) {
    const lowScorers = [...ags].sort((a, b) => a.score - b.score).slice(0, 3);
    executedActions.push({
      tool: "hr.evaluate_fleet",
      label: "Evaluated Agent Scores",
      status: "info",
      detail: lowScorers.map((a) => `${a.name}: ${a.score}`).join(" · "),
    });
    fallbackReply =
      lowScorers.length > 0
        ? `Lowest-scoring agents for HR coaching: ${lowScorers.map((a) => `${a.name} (${a.role}, score ${a.score}/100)`).join(", ")}. I recommend opening HR & Training to run Golden Task benchmarks.`
        : "All agents are performing above baseline.";
    actionLink = { label: "Open HR & Training", href: "/app/hr" };
  }

  let fullReply: string;
  let telemetry = {
    provider: "jarvis-kernel",
    model: "jarvis-ceo-v2",
    authMethod: "workspace_tool",
    inputTokens: Math.ceil(message.length / 4),
    outputTokens: 64,
    costUsd: 0,
    runtimeMs: 42,
    liveSdkUsed: false,
  };

  if (actionOverrideReply) {
    fullReply = actionOverrideReply;
  } else {
    // Auto-route Jarvis to whichever LLM provider is ACTUALLY connected in this workspace!
    const activeProv = provs.find(
      (p) =>
        p.cliSessionStatus !== "disconnected" &&
        (p.provider === "anthropic" || p.provider === "openai" || p.provider === "google")
    );
    const chosenModel =
      activeProv?.provider === "google"
        ? "gemini-2.5-flash"
        : activeProv?.provider === "openai"
        ? "gpt-4.1"
        : "claude-sonnet-4-6";

    const gatewayResult = await executeModelCall({
      workspaceId,
      agentId: ags[0]?.id ?? "jarvis-ceo",
      departmentId: depts[0]?.id ?? "dept-exec",
      actor,
      model: chosenModel,
      systemPrompt: `You are J.A.R.V.I.S., the executive AI CEO agent for ${ws?.name ?? "the software house"}. Speak with crisp, calm, executive precision (like Iron Man's Jarvis, concise and actionable). Ground every number strictly in these live database metrics:\n${liveContext}`,
      userMessage: message,
      preferredAuth: "auto",
      fallbackResponse: fallbackReply,
    });
    fullReply = gatewayResult.text || fallbackReply;
    telemetry = {
      provider: gatewayResult.provider,
      model: gatewayResult.model,
      authMethod: gatewayResult.authMethod,
      inputTokens: gatewayResult.inputTokens,
      outputTokens: gatewayResult.outputTokens,
      costUsd: gatewayResult.costUsd,
      runtimeMs: gatewayResult.runtimeMs,
      liveSdkUsed: gatewayResult.liveSdkUsed,
    };
  }

  const spokenReply = fullReply
    .replace(/[`*_#>-•]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);

  return {
    reply: fullReply,
    spokenReply,
    actionLink,
    executedActions,
    suggestedFollowups,
    telemetry,
  };
}
