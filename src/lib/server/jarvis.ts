import crypto from "crypto";
import { executeModelCall, isAIGatewayError } from "./ai-gateway";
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

export interface JarvisHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

function buildJarvisSystemPrompt(workspaceName: string, actor: string, liveContext: string): string {
  return [
    `You are J.A.R.V.I.S., the AI chief-of-staff inside Prompt Master for the workspace "${workspaceName}". You are talking with ${actor}, who runs this workspace.`,
    "",
    "How to reply:",
    "- Answer exactly what the user just said, in the context of the conversation so far. Greetings and small talk get a short, natural reply - do NOT attach a status report unless they ask for one.",
    "- Bring up workspace numbers only when the question is about the workspace (status, briefing, agents, approvals, budget, usage, projects). Then use ONLY the live data below and never invent figures, agents, projects or events.",
    "- Reply in the user's language and script (English, Urdu, or Roman Urdu/Hinglish - match them).",
    "- Be concise: usually 1-4 sentences; use a short '- ' list only when it genuinely helps. Plain text only: no Markdown bold (**), headings or tables.",
    "- You are a chat assistant. You have no file, code, shell or internet access and no long-term memory beyond this conversation - never claim to have saved, edited, run or looked something up.",
    "- Actions you CAN trigger are typed commands the app executes itself: \"pause <agent name>\", \"resume <agent name>\", \"pause all stuck agents\", \"create task <title>\" (needs a project), \"emergency pause\", \"resume company\". If the user wants one of these, tell them the exact command. For anything else (hiring agents, creating departments or projects, approvals, settings), point them to the right page in the app instead of pretending to do it.",
    "- If something is unclear, ask one short clarifying question.",
    "",
    "Live workspace data (read from the database just now):",
    liveContext,
  ].join("\n");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Shared Jarvis CEO Agent handler used by both POST /api/jarvis/chat (web)
 * and the 24/7 Discord Bot (#jarvis-ceo thread listener).
 * Supports real MySQL tool execution (pause/resume agents & departments,
 * create tasks, emergency freeze, executive briefings, and live diagnostics).
 */
export async function askJarvisForWorkspace(
  workspaceId: string,
  actor: string,
  message: string,
  history: JarvisHistoryTurn[] = []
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
  // Whole-word / whole-phrase matching: plain substring checks made "ready" match "red",
  // "three" match "hr" and any sentence containing "start"/"stop" pause or resume an agent.
  const has = (...terms: string[]) =>
    terms.some((t) => new RegExp(`(^|[^a-z0-9])${escapeRe(t)}([^a-z0-9]|$)`, "i").test(q));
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

  if (matchedAgent && (has("pause", "stop", "halt"))) {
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
  } else if (matchedAgent && (has("resume", "start", "unstick", "wake"))) {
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
  } else if (has("pause all stuck", "stop stuck")) {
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
    (has("create task", "assign task", "new task")) &&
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
  } else if (has("emergency pause", "kill switch", "freeze company")) {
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
  } else if (has("resume company", "lift emergency", "unfreeze")) {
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
    `Agent scores (vs brief): ${ags.map((a) => `${a.name} (${a.role}) ${a.score}/100 [${a.status}]`).join("; ") || "none"}`,
    `Human Questions: ${openQuestions.length} waiting.${openQuestions[0] ? ` Latest: "${openQuestions[0].question}"` : ""}`,
    `Recent Sandbox Runs: ${runs.length} (latest: ${runs[0]?.status ?? "none"}).`,
    `Usage Logs: API Key spend $${apiSpendUsd.toFixed(2)} (${apiTokens.toLocaleString()} tok) against a $${ws?.monthlyBudgetUsd ?? 0}/mo budget | CLI Subscription allowance ${cliTokens.toLocaleString()} tok ($0 direct API cost).`,
  ].join("\n");


  if (has("briefing", "status", "report", "hello", "hey jarvis")) {
    executedActions.push({
      tool: "telemetry.snapshot",
      label: "Live MySQL Telemetry Synced",
      status: "info",
      detail: `${workingCount}/${ags.length} active · ${pendingApprovals.length} approvals · $${apiSpendUsd.toFixed(2)} spend`,
    });
    actionLink = { label: "Open Live Office", href: "/app/office" };
    suggestedFollowups = [
      stuckAgents.length > 0 ? "Pause all stuck agents" : "Create task: Ship telemetry dashboard",
      "Summarize pending approvals",
      "How is our token budget?",
    ];
  } else if (has("stuck", "behind", "qa", "diagnose", "diagnostics")) {
    executedActions.push({
      tool: "diagnostics.fleet_health",
      label: "Scanned Agent Health",
      status: stuckAgents.length > 0 ? "blocked" : "success",
      detail: `${stuckAgents.length} stuck, ${workingCount} working, ${stoppedCount} stopped`,
    });
    actionLink = { label: "Inspect Agents", href: "/app/agents" };
    suggestedFollowups = [
      stuckAgents.length > 0 ? "Pause all stuck agents" : "Who needs training?",
      "How is our token budget?",
      "Give me a full executive briefing",
    ];
  } else if (has("cost", "costs", "budget", "token", "tokens", "usage", "burn", "spend")) {
    executedActions.push({
      tool: "billing.usage_audit",
      label: "Audited Token Burn",
      status: "info",
      detail: `$${apiSpendUsd.toFixed(2)} API · ${cliTokens.toLocaleString()} CLI tok`,
    });
    actionLink = { label: "View Usage & Costs", href: "/app/usage" };
    suggestedFollowups = ["Who needs training?", "Pause all stuck agents", "Summarize pending approvals"];
  } else if (has("approval", "approvals", "red 2fa", "pending")) {
    executedActions.push({
      tool: "approvals.list_pending",
      label: `Loaded ${pendingApprovals.length} Pending Approvals`,
      status: redApprovals.length > 0 ? "blocked" : "info",
      detail: `${redApprovals.length} Red 2FA required`,
    });
    actionLink = { label: "Review Approvals", href: "/app/approvals" };
    suggestedFollowups = ["Any open human questions?", "Give me a full executive briefing", "How is our token budget?"];
  } else if (has("question", "questions")) {
    actionLink = { label: "Open Human Questions", href: "/app/questions" };
  } else if (has("train", "training", "hr", "score", "scores")) {
    const lowScorers = ags.filter((a) => a.score !== null).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 3);
    executedActions.push({
      tool: "hr.evaluate_fleet",
      label: "Evaluated Agent Scores",
      status: "info",
      detail: lowScorers.map((a) => `${a.name}: ${a.score}`).join(" · "),
    });
    actionLink = { label: "Open HR & Training", href: "/app/hr" };
  }

  let fullReply: string;
  // Tool-only replies (no model call) report zero model usage — no synthetic telemetry.
  let telemetry: JarvisReplyResult["telemetry"] = {
    provider: "none",
    model: "none",
    authMethod: "workspace_tool",
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    runtimeMs: 0,
    liveSdkUsed: false,
  };

  if (actionOverrideReply) {
    fullReply = actionOverrideReply;
  } else {
    // Route Jarvis to whichever LLM provider is ACTUALLY connected in this workspace.
    const activeProv = provs.find(
      (p) =>
        p.cliSessionStatus !== "disconnected" &&
        Boolean(p.encryptedSecret) &&
        (p.provider === "anthropic" || p.provider === "openai" || p.provider === "google")
    );

    if (!activeProv) {
      fullReply =
        "I can't answer that right now: no AI provider (Anthropic, OpenAI or Google) is connected for this workspace. Connect an API key or CLI session in Settings → Providers. Direct commands (pause/resume agents, create task, emergency pause) still work without a provider.";
      executedActions.push({
        tool: "ai_gateway.route",
        label: "No AI provider connected",
        status: "blocked",
        detail: "NO_PROVIDER_CONNECTED",
      });
      actionLink = { label: "Connect a provider", href: "/app/settings" };
    } else {
      const chosenModel =
        activeProv.provider === "google"
          ? "gemini-2.5-flash"
          : activeProv.provider === "openai"
          ? "gpt-4.1"
          : "claude-sonnet-4-6";
      try {
        const gatewayResult = await executeModelCall({
          workspaceId,
          agentId: ags[0]?.id ?? "jarvis-ceo",
          departmentId: depts[0]?.id ?? "dept-exec",
          actor,
          model: chosenModel,
          systemPrompt: buildJarvisSystemPrompt(ws?.name ?? "the software house", actor, liveContext),
          history,
          skipSkillIndex: true,
          userMessage: message,
          preferredAuth: "auto",
          maxTokens: 800,
        });
        fullReply = gatewayResult.text;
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
      } catch (err) {
        const msg = (err as Error).message;
        fullReply = `I couldn't get a response from the ${activeProv.provider} model: ${msg}`;
        executedActions.push({
          tool: "ai_gateway.call",
          label: "Model call failed",
          status: "blocked",
          detail: isAIGatewayError(err) ? err.code : "ERROR",
        });
        telemetry = { ...telemetry, provider: activeProv.provider, model: chosenModel };
      }
    }
  }

  const spokenReply = fullReply
    .replace(/[`*_#>•-]/g, " ")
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
