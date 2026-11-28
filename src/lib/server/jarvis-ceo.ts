import crypto from "crypto";
import { and, asc, desc, eq, lte, or } from "drizzle-orm";
import { composeAgentSystemPrompt, executeModelCall, isAIGatewayError } from "./ai-gateway";
import { getMysqlDb } from "./db";
import { enforceAgentQuota, enforceDepartmentQuota } from "./quota-guard";
import { enqueueTaskExecution } from "./queue";
import {
  agentMeetings,
  agentMessages,
  ceoDirectives,
  type MeetingActionItemJson,
  type MeetingTurnJson,
  workspaces,
} from "./schema";
import { withWorkspaceScope } from "./tenant-db";
import { getWorkspaceModels, isModelAvailable } from "./model-catalog";

/**
 * Jarvis CEO engine: the company-level layer above the agents.
 * - Directives: standing orders from Jarvis that every agent's prompt includes (agents follow Jarvis).
 * - Agent messaging: Jarvis (or one agent) asks another agent; the agent answers with its own model + brief.
 * - Meetings: Jarvis convenes agents, each speaks in rounds, Jarvis writes minutes and action items (-> tasks).
 * - Audits: grounded per-agent / per-department reports built only from recorded data.
 * Pattern: orchestrator-workers / supervisor hierarchy; every action is tenant-scoped and audit-logged.
 */

function requireDb() {
  const db = getMysqlDb();
  if (!db) throw new Error("Database is not configured.");
  return db;
}

const newId = () => crypto.randomUUID();
type Tenant = ReturnType<typeof withWorkspaceScope>;
type AgentRow = Awaited<ReturnType<Tenant["agents"]["list"]>>[number];

/**
 * Model for Jarvis itself: the workspace's chosen Jarvis model when its provider is connected, otherwise the
 * balanced model from the live catalog of the first connected text provider.
 */
export async function resolveJarvisModel(workspaceId: string): Promise<{ model: string; provider: string } | null> {
  const [catalog, wsRows] = await Promise.all([
    getWorkspaceModels(workspaceId).catch(() => null),
    requireDb().select({ m: workspaces.jarvisModel }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1),
  ]);
  const chosen = wsRows[0]?.m;
  if (catalog) {
    const providerOf = { claude: "anthropic", gemini: "google", codex: "openai" } as const;
    if (chosen) {
      const g = catalog.groups.find((x) => x.models.some((m) => m.id === chosen));
      if (g) return { model: chosen, provider: providerOf[g.provider] };
    }
    const g = catalog.groups.find((x) => x.connected && x.models.length);
    if (g) {
      const pick = g.models.find((m) => m.tier === "balanced") ?? g.models[0];
      return { model: pick.id, provider: providerOf[g.provider] };
    }
  }
  const provs = await withWorkspaceScope(workspaceId).providers.list();
  const active = provs.find(
    (p) =>
      p.cliSessionStatus !== "disconnected" &&
      Boolean(p.encryptedSecret) &&
      (p.provider === "anthropic" || p.provider === "openai" || p.provider === "google") &&
      !(p.provider === "google" && p.authMethod === "cli_oauth")
  );
  if (!active) return null;
  const model =
    active.provider === "google" ? "gemini-2.5-flash" : active.provider === "openai" ? "gpt-4.1" : "claude-sonnet-4-6";
  return { model, provider: active.provider };
}

// ─────────────────────────── Directives ───────────────────────────

export async function listDirectives(workspaceId: string, includeInactive = false) {
  const db = requireDb();
  const conds = [eq(ceoDirectives.workspaceId, workspaceId)];
  if (!includeInactive) conds.push(eq(ceoDirectives.active, true));
  return db.select().from(ceoDirectives).where(and(...conds)).orderBy(desc(ceoDirectives.createdAt)).limit(100);
}

export async function issueDirective(
  workspaceId: string,
  input: { scope: "company" | "department" | "agent"; targetId?: string | null; text: string; createdBy: string }
) {
  const tenant = withWorkspaceScope(workspaceId);
  let targetName = "whole company";
  if (input.scope === "department") {
    const d = input.targetId ? await tenant.departments.getById(input.targetId) : null;
    if (!d) throw new Error("Department not found.");
    targetName = d.name;
  } else if (input.scope === "agent") {
    const a = input.targetId ? await tenant.agents.getById(input.targetId) : null;
    if (!a) throw new Error("Agent not found.");
    targetName = a.name;
  }
  const text = input.text.trim().slice(0, 1000);
  if (!text) throw new Error("Directive text is empty.");
  const id = newId();
  await requireDb()
    .insert(ceoDirectives)
    .values({
      id,
      workspaceId,
      scope: input.scope,
      targetId: input.scope === "company" ? null : input.targetId ?? null,
      text,
      active: true,
      createdBy: input.createdBy.slice(0, 160),
    });
  await tenant.auditLogs.insert({
    actor: input.createdBy,
    action: "CEO_DIRECTIVE_ISSUED",
    target: targetName,
    metadata: { directiveId: id, scope: input.scope, text },
  });
  return { id, targetName, text };
}

export async function revokeDirective(workspaceId: string, directiveId: string, actor: string) {
  const db = requireDb();
  const rows = await db
    .select()
    .from(ceoDirectives)
    .where(and(eq(ceoDirectives.workspaceId, workspaceId), eq(ceoDirectives.id, directiveId)))
    .limit(1);
  if (!rows[0]) throw new Error("Directive not found.");
  await db
    .update(ceoDirectives)
    .set({ active: false })
    .where(and(eq(ceoDirectives.workspaceId, workspaceId), eq(ceoDirectives.id, directiveId)));
  await withWorkspaceScope(workspaceId).auditLogs.insert({
    actor,
    action: "CEO_DIRECTIVE_REVOKED",
    target: directiveId,
    metadata: { text: rows[0].text },
  });
  return rows[0];
}

/** Directives that apply to one agent (company-wide + its department + itself), as prompt text. */
export async function directivesPromptForAgent(workspaceId: string, agent: { id: string; departmentId: string }) {
  const db = getMysqlDb();
  if (!db) return "";
  const rows = await db
    .select()
    .from(ceoDirectives)
    .where(
      and(
        eq(ceoDirectives.workspaceId, workspaceId),
        eq(ceoDirectives.active, true),
        or(
          eq(ceoDirectives.scope, "company"),
          and(eq(ceoDirectives.scope, "department"), eq(ceoDirectives.targetId, agent.departmentId)),
          and(eq(ceoDirectives.scope, "agent"), eq(ceoDirectives.targetId, agent.id))
        )
      )
    )
    .orderBy(asc(ceoDirectives.createdAt))
    .limit(30);
  if (rows.length === 0) return "";
  return `\n\nStanding directives from Jarvis, the company CEO (follow them unless they conflict with your boundaries or safety rules):\n${rows
    .map((r) => `- [${r.scope}] ${r.text}`)
    .join("\n")}`;
}

// ─────────────────────────── Agent context / audits ───────────────────────────

async function agentWorkSummary(tenant: Tenant, agent: AgentRow): Promise<string> {
  const [tasks, runs] = await Promise.all([tenant.projectTasks.list(), tenant.sandboxRuns.list(50)]);
  const mine = tasks.filter((t) => t.assignedAgentId === agent.id).slice(0, 15);
  const myRuns = runs.filter((r) => r.agentId === agent.id).slice(0, 5);
  const lines = [
    `Status: ${agent.status}. Score: ${agent.score ?? "not evaluated yet"}.`,
    mine.length
      ? `Assigned tasks:\n${mine
          .map((t) => `- [${t.kanbanStage}] ${t.title} (priority ${t.priority}${t.prUrl ? `, PR ${t.prUrl}` : ""}${t.reworkCount ? `, rework x${t.reworkCount}` : ""})`)
          .join("\n")}`
      : "Assigned tasks: none recorded.",
    myRuns.length
      ? `Recent sandbox runs:\n${myRuns.map((r) => `- ${r.status}${r.exitSummary ? `: ${r.exitSummary.slice(0, 160)}` : ""}`).join("\n")}`
      : "Recent sandbox runs: none.",
  ];
  return lines.join("\n");
}

export async function auditAgent(workspaceId: string, agentId: string): Promise<string> {
  const tenant = withWorkspaceScope(workspaceId);
  const agent = await tenant.agents.getById(agentId);
  if (!agent) throw new Error(`Agent ${agentId} not found.`);
  const [depts, evals, usage] = await Promise.all([
    tenant.departments.list(),
    tenant.hrEvaluations.list(),
    tenant.usageLogs.list({ since: new Date(Date.now() - 30 * 86400_000) }),
  ]);
  const dept = depts.find((d) => d.id === agent.departmentId);
  const myEvals = evals.filter((e) => e.agentId === agentId).slice(0, 3);
  const myUsage = usage.filter((u) => u.agentId === agentId);
  const tokens = myUsage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0);
  const cost = myUsage.reduce((s, u) => s + u.costUsd, 0);
  const msgs = await requireDb()
    .select()
    .from(agentMessages)
    .where(
      and(
        eq(agentMessages.workspaceId, workspaceId),
        or(eq(agentMessages.toAgentId, agentId), eq(agentMessages.fromId, agentId))
      )
    )
    .orderBy(desc(agentMessages.createdAt))
    .limit(5);
  return [
    `AUDIT: ${agent.name} (${agent.role}, ${agent.level}) in ${dept?.name ?? "unknown department"}; model ${agent.model}; credential ${agent.credentialSource}.`,
    `Brief - purpose: ${agent.promptConfig5Layer.layer2Purpose}`,
    `Job: ${agent.promptConfig5Layer.layer3JobAndKpis.job}`,
    agent.promptConfig5Layer.layer3JobAndKpis.kpis.length ? `KPIs: ${agent.promptConfig5Layer.layer3JobAndKpis.kpis.join("; ")}` : "KPIs: none set.",
    await agentWorkSummary(tenant, agent),
    `Model usage (30 days): ${myUsage.length} calls, ${tokens.toLocaleString()} tokens, $${cost.toFixed(2)} API cost.`,
    myEvals.length
      ? `HR evaluations: ${myEvals
          .map((e) => `score ${e.score} (accepted ${(e.acceptedRate * 100).toFixed(0)}%, rework ${(e.reworkRate * 100).toFixed(0)}%${e.needsTraining ? ", needs training" : ""})`)
          .join("; ")}`
      : "HR evaluations: none yet.",
    msgs.length ? `Recent messages:\n${msgs.map((m) => `- ${m.fromName} -> ${m.toName ?? "?"}: ${m.content.slice(0, 160)}`).join("\n")}` : "Recent messages: none.",
  ].join("\n");
}

export async function auditDepartment(workspaceId: string, departmentId: string): Promise<string> {
  const tenant = withWorkspaceScope(workspaceId);
  const dept = await tenant.departments.getById(departmentId);
  if (!dept) throw new Error(`Department ${departmentId} not found.`);
  const [ags, tasks, usage] = await Promise.all([
    tenant.agents.list(),
    tenant.projectTasks.list(),
    tenant.usageLogs.list({ since: new Date(Date.now() - 30 * 86400_000) }),
  ]);
  const members = ags.filter((a) => a.departmentId === departmentId);
  const ids = new Set(members.map((a) => a.id));
  const dTasks = tasks.filter((t) => t.assignedAgentId && ids.has(t.assignedAgentId));
  const byStage = (s: string) => dTasks.filter((t) => t.kanbanStage === s).length;
  const dUsage = usage.filter((u) => u.departmentId === departmentId);
  return [
    `AUDIT: department ${dept.name}${dept.paused ? " [PAUSED]" : ""} - ${dept.purpose}`,
    `Budget: $${dept.monthlyBudgetUsd}/month, ${dept.dailyTokenLimit.toLocaleString()} tokens/day.`,
    `Members (${members.length}): ${members.map((a) => `${a.name} (${a.role}) [${a.status}] score ${a.score ?? "n/a"}`).join("; ") || "none"}`,
    `Tasks: ${dTasks.length} total - backlog ${byStage("backlog")}, in progress ${byStage("in_progress")}, in review ${byStage("in_review")}, done ${byStage("done")}.`,
    `Usage (30 days): ${dUsage.length} model calls, $${dUsage.reduce((s, u) => s + u.costUsd, 0).toFixed(2)} API cost.`,
  ].join("\n");
}

// ─────────────────────────── Agent messaging ───────────────────────────

async function agentSystemPrompt(workspaceId: string, tenant: Tenant, agent: AgentRow, setting: string): Promise<string> {
  const [ws, depts] = await Promise.all([tenant.workspace.get(), tenant.departments.list()]);
  const dept = depts.find((d) => d.id === agent.departmentId);
  return [
    composeAgentSystemPrompt(agent.promptConfig5Layer),
    "",
    `You are ${agent.name}, ${agent.role} in the ${dept?.name ?? "company"} department of "${ws?.name ?? "the company"}". Jarvis is the company's AI CEO and your manager; you report to Jarvis and work with the other agents.`,
    setting,
    "Rules: be concrete and honest. Report only work that is recorded below; never invent progress, pull requests, numbers or completed work. If nothing is recorded, say so and propose concrete next steps. Plain text, no Markdown headings or tables, usually under 120 words. Reply in the language you were addressed in.",
    "",
    "Your recorded work (from the company database):",
    await agentWorkSummary(tenant, agent),
    await directivesPromptForAgent(workspaceId, agent),
  ].join("\n");
}

async function callAsAgent(
  workspaceId: string,
  agent: AgentRow,
  systemPrompt: string,
  userMessage: string,
  actor: string
): Promise<{ text: string; ok: boolean }> {
  const base = {
    workspaceId,
    agentId: agent.id,
    departmentId: agent.departmentId,
    actor,
    systemPrompt,
    userMessage,
    skipSkillIndex: false,
    maxTokens: 700,
    cliTimeoutMs: 150_000,
  };
  try {
    const res = await executeModelCall({
      ...base,
      model: agent.model,
      preferredAuth: agent.credentialSource === "api_key" ? "api_key" : agent.credentialSource === "cli_session" ? "cli_session" : "auto",
    });
    return { text: res.text.trim(), ok: true };
  } catch (err) {
    // The agent's own provider isn't connected: fall back to the provider Jarvis uses.
    if (isAIGatewayError(err) && (err.code === "NO_PROVIDER_CONNECTED" || err.code === "PROVIDER_AUTH_MISMATCH")) {
      const j = await resolveJarvisModel(workspaceId);
      if (j) {
        try {
          const res = await executeModelCall({ ...base, model: j.model, preferredAuth: "auto" });
          return { text: res.text.trim(), ok: true };
        } catch (err2) {
          return { text: `(could not respond: ${(err2 as Error).message.slice(0, 200)})`, ok: false };
        }
      }
    }
    return { text: `(could not respond: ${(err as Error).message.slice(0, 200)})`, ok: false };
  }
}

async function logMessage(row: Omit<typeof agentMessages.$inferInsert, "id">) {
  await requireDb().insert(agentMessages).values({ id: newId(), ...row });
}

/**
 * Sends a message to an agent (from Jarvis, the user, or another agent) and returns the agent's real reply.
 * Both sides are stored in agent_messages so the conversation is visible in the Agent Comms feed.
 */
export async function messageAgent(
  workspaceId: string,
  input: {
    toAgentId: string;
    message: string;
    from: { kind: "jarvis" | "user" | "agent"; id?: string | null; name: string };
    actor: string;
    threadId?: string;
  }
): Promise<{ threadId: string; agentName: string; reply: string; ok: boolean }> {
  const tenant = withWorkspaceScope(workspaceId);
  const agent = await tenant.agents.getById(input.toAgentId);
  if (!agent) throw new Error(`Agent ${input.toAgentId} not found.`);
  if (agent.status === "stopped") throw new Error(`${agent.name} is paused. Resume the agent before messaging it.`);
  const threadId = input.threadId ?? newId();
  const message = input.message.trim().slice(0, 4000);

  let fromLine = `${input.from.name} (Jarvis, the CEO)`;
  if (input.from.kind === "agent" && input.from.id) {
    const fromAgent = await tenant.agents.getById(input.from.id);
    if (!fromAgent) throw new Error(`Agent ${input.from.id} not found.`);
    fromLine = `${fromAgent.name} (${fromAgent.role}), a colleague`;
  } else if (input.from.kind === "user") {
    fromLine = `${input.from.name}, the company owner`;
  }

  const prior = await requireDb()
    .select()
    .from(agentMessages)
    .where(and(eq(agentMessages.workspaceId, workspaceId), eq(agentMessages.threadId, threadId)))
    .orderBy(asc(agentMessages.createdAt))
    .limit(12);

  await logMessage({
    workspaceId,
    threadId,
    fromKind: input.from.kind,
    fromId: input.from.id ?? null,
    fromName: input.from.name.slice(0, 160),
    toAgentId: agent.id,
    toName: agent.name,
    content: message,
    meetingId: null,
  });

  const system = await agentSystemPrompt(
    workspaceId,
    tenant,
    agent,
    `You are answering a direct internal message from ${fromLine}.`
  );
  const transcript = prior.length
    ? `Earlier in this thread:\n${prior.map((m) => `${m.fromName}: ${m.content}`).join("\n")}\n\nNew message from ${fromLine}:\n${message}`
    : `Message from ${fromLine}:\n${message}`;
  const res = await callAsAgent(workspaceId, agent, system, transcript, input.actor);

  await logMessage({
    workspaceId,
    threadId,
    fromKind: "agent",
    fromId: agent.id,
    fromName: agent.name,
    toAgentId: input.from.kind === "agent" ? input.from.id ?? null : null,
    toName: input.from.kind === "agent" ? fromLine.split(" (")[0] : input.from.name.slice(0, 160),
    content: res.text,
    meetingId: null,
  });
  await tenant.auditLogs.insert({
    actor: input.actor,
    action: "AGENT_MESSAGE",
    target: `${input.from.name} -> ${agent.name}`,
    metadata: { threadId, ok: res.ok },
  });
  return { threadId, agentName: agent.name, reply: res.text, ok: res.ok };
}

export async function listAgentMessages(workspaceId: string, limit = 60) {
  return requireDb()
    .select()
    .from(agentMessages)
    .where(eq(agentMessages.workspaceId, workspaceId))
    .orderBy(desc(agentMessages.createdAt))
    .limit(limit);
}

// ─────────────────────────── Meetings ───────────────────────────

export async function listMeetings(workspaceId: string, limit = 30) {
  return requireDb()
    .select()
    .from(agentMeetings)
    .where(eq(agentMeetings.workspaceId, workspaceId))
    .orderBy(desc(agentMeetings.createdAt))
    .limit(limit);
}

export async function getMeeting(workspaceId: string, meetingId: string) {
  const rows = await requireDb()
    .select()
    .from(agentMeetings)
    .where(and(eq(agentMeetings.workspaceId, workspaceId), eq(agentMeetings.id, meetingId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function createMeeting(
  workspaceId: string,
  input: {
    title: string;
    agenda: string;
    agentIds?: string[];
    departmentId?: string | null;
    scheduledFor?: Date | null;
    createdBy: string;
    createdByUserId?: string | null;
  }
) {
  const tenant = withWorkspaceScope(workspaceId);
  const ags = await tenant.agents.list();
  let ids = (input.agentIds ?? []).filter((id) => ags.some((a) => a.id === id));
  if (input.departmentId) ids = [...new Set([...ids, ...ags.filter((a) => a.departmentId === input.departmentId).map((a) => a.id)])];
  if (ids.length === 0) throw new Error("A meeting needs at least one existing agent (give agent IDs or a department).");
  ids = ids.slice(0, 8);
  const when = input.scheduledFor && input.scheduledFor.getTime() > Date.now() + 30_000 ? input.scheduledFor : null;
  const id = newId();
  await requireDb()
    .insert(agentMeetings)
    .values({
      id,
      workspaceId,
      title: input.title.trim().slice(0, 200) || "Team meeting",
      agenda: input.agenda.trim().slice(0, 4000) || input.title,
      participantIds: ids,
      status: "scheduled",
      scheduledFor: when,
      transcriptJson: [],
      minutes: null,
      actionItemsJson: [],
      createdBy: input.createdBy.slice(0, 160),
      createdByUserId: input.createdByUserId ?? null,
    });
  await tenant.auditLogs.insert({
    actor: input.createdBy,
    action: when ? "MEETING_SCHEDULED" : "MEETING_CREATED",
    target: input.title.slice(0, 120),
    metadata: { meetingId: id, participants: ids, scheduledFor: when?.toISOString() ?? null },
  });
  return { id, participantIds: ids, scheduledFor: when };
}

function parseMinutes(raw: string): { minutes: string; actionItems: { title: string; owner: string | null }[] } {
  const m = raw.match(/<action_items>([\s\S]*?)<\/action_items>/i);
  let items: { title: string; owner: string | null }[] = [];
  if (m) {
    try {
      const parsed = JSON.parse(m[1].trim()) as { title?: string; owner?: string | null }[];
      if (Array.isArray(parsed)) {
        items = parsed
          .filter((x) => x && typeof x.title === "string" && x.title.trim())
          .slice(0, 12)
          .map((x) => ({ title: String(x.title).trim().slice(0, 190), owner: x.owner ? String(x.owner) : null }));
      }
    } catch {
      items = [];
    }
  }
  const minutes = raw
    .replace(/<action_items>[\s\S]*?<\/action_items>/i, "")
    .replace(/\*\*/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^-{3,}\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { minutes, actionItems: items };
}

/**
 * Runs a meeting for real: every participant answers the agenda with its own model and brief
 * (round 1 in parallel), then reacts to the others (round 2), then Jarvis writes minutes + action items.
 * With createTasks, action items owned by an agent become backlog tasks in the first project.
 */
export async function runMeeting(
  workspaceId: string,
  meetingId: string,
  opts: { actor: string; rounds?: number; createTasks?: boolean } = { actor: "Jarvis" }
) {
  const db = requireDb();
  const tenant = withWorkspaceScope(workspaceId);
  const meeting = await getMeeting(workspaceId, meetingId);
  if (!meeting) throw new Error("Meeting not found.");
  if (meeting.status === "running" || meeting.status === "completed") throw new Error(`Meeting is already ${meeting.status}.`);

  // Claim the meeting atomically so the worker and the web app never run it twice.
  const claim = await db
    .update(agentMeetings)
    .set({ status: "running" })
    .where(and(eq(agentMeetings.id, meetingId), eq(agentMeetings.workspaceId, workspaceId), eq(agentMeetings.status, meeting.status)));
  const affected = (claim as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 1;
  if (affected === 0) throw new Error("Meeting was started by another process.");

  const transcript: MeetingTurnJson[] = [];
  try {
    const ws = await tenant.workspace.get();
    if (ws?.companyPaused) throw new Error("Workspace Emergency Off is active.");
    const ags = await tenant.agents.list();
    const participants = meeting.participantIds
      .map((id) => ags.find((a) => a.id === id))
      .filter((a): a is AgentRow => Boolean(a) && a!.status !== "stopped");
    if (participants.length === 0) throw new Error("None of the invited agents are available (deleted or paused).");
    const roster = participants.map((a) => `${a.name} (${a.role})`).join(", ");
    const jarvisModel = await resolveJarvisModel(workspaceId);
    if (!jarvisModel) throw new Error("No AI provider is connected for Jarvis.");

    transcript.push({
      speakerKind: "jarvis",
      speakerId: null,
      speakerName: "Jarvis",
      round: 0,
      content: `Meeting "${meeting.title}" opened. Agenda: ${meeting.agenda}. Attendees: ${roster}.`,
    });

    const rounds = Math.min(2, Math.max(1, opts.rounds ?? 2));
    for (let round = 1; round <= rounds; round++) {
      const sofar = transcript.map((t) => `${t.speakerName}: ${t.content}`).join("\n\n");
      const turns = await Promise.all(
        participants.map(async (agent) => {
          const system = await agentSystemPrompt(
            workspaceId,
            tenant,
            agent,
            `You are in a company meeting chaired by Jarvis. Attendees: ${roster}.`
          );
          const ask =
            round === 1
              ? `Meeting agenda: ${meeting.agenda}\n\nGive your update and input on the agenda from your role: status of your work, blockers, what you propose to do next, and anything you need from a colleague.`
              : `Meeting transcript so far:\n${sofar}\n\nRound 2: respond briefly to what your colleagues said. Agree on owners and next steps, raise disagreements or dependencies. Do not repeat your first update.`;
          const res = await callAsAgent(workspaceId, agent, system, ask, opts.actor);
          return { speakerKind: "agent" as const, speakerId: agent.id, speakerName: agent.name, round, content: res.text, error: !res.ok };
        })
      );
      transcript.push(...turns);
      await db.update(agentMeetings).set({ transcriptJson: transcript }).where(eq(agentMeetings.id, meetingId));
      if (turns.every((t) => t.error)) throw new Error(`No agent could respond: ${turns[0]?.content ?? ""}`);
    }

    const minutesPrompt = `You are Jarvis, the company's AI CEO, closing the meeting "${meeting.title}".\nAgenda: ${meeting.agenda}\n\nFull transcript:\n${transcript
      .map((t) => `${t.speakerName}: ${t.content}`)
      .join("\n\n")}\n\nWrite concise meeting minutes in plain text: summary (2-4 sentences), decisions, risks/blockers. Use only what was said. Then output the action items as JSON exactly like:\n<action_items>[{"title":"...","owner":"<attendee name or null>"}]</action_items>`;
    const minutesRes = await executeModelCall({
      workspaceId,
      agentId: participants[0].id,
      departmentId: participants[0].departmentId,
      actor: opts.actor,
      model: jarvisModel.model,
      systemPrompt: "You are Jarvis, an executive AI that writes accurate, concise meeting minutes. Never invent facts.",
      userMessage: minutesPrompt,
      skipSkillIndex: true,
      maxTokens: 1200,
      cliTimeoutMs: 150_000,
    });
    const parsed = parseMinutes(minutesRes.text);

    const actionItems: MeetingActionItemJson[] = [];
    const projs = opts.createTasks ? await tenant.projects.list() : [];
    for (const item of parsed.actionItems) {
      const owner = item.owner
        ? participants.find((a) => a.name.toLowerCase() === item.owner!.toLowerCase()) ??
          participants.find((a) => item.owner!.toLowerCase().includes(a.name.split(" ")[0].toLowerCase()))
        : undefined;
      let taskId: string | null = null;
      if (opts.createTasks && projs[0]) {
        taskId = `task-${crypto.randomUUID().slice(0, 8)}`;
        await tenant.projectTasks.create({
          id: taskId,
          projectId: projs[0].id,
          title: item.title.slice(0, 190),
          description: `Action item from meeting "${meeting.title}" (chaired by Jarvis).`,
          kanbanStage: "backlog",
          priority: "medium",
          assignedAgentId: owner?.id ?? null,
          branchName: null,
          prNumber: null,
          prUrl: null,
          qualityGateStatus: null,
          evidenceIds: [],
          reworkCount: 0,
        });
      }
      actionItems.push({ title: item.title, ownerAgentId: owner?.id ?? null, ownerName: owner?.name ?? item.owner, taskId });
    }

    transcript.push({ speakerKind: "jarvis", speakerId: null, speakerName: "Jarvis", round: rounds + 1, content: parsed.minutes });
    await db
      .update(agentMeetings)
      .set({ status: "completed", transcriptJson: transcript, minutes: parsed.minutes, actionItemsJson: actionItems, completedAt: new Date(), error: null })
      .where(eq(agentMeetings.id, meetingId));
    // Mirror into the comms feed so meetings appear next to direct messages.
    await logMessage({
      workspaceId,
      threadId: meetingId,
      fromKind: "jarvis",
      fromId: null,
      fromName: "Jarvis",
      toAgentId: null,
      toName: `Meeting: ${meeting.title}`.slice(0, 160),
      content: parsed.minutes.slice(0, 4000),
      meetingId,
    });
    await tenant.auditLogs.insert({
      actor: opts.actor,
      action: "MEETING_COMPLETED",
      target: meeting.title.slice(0, 120),
      metadata: { meetingId, participants: participants.map((a) => a.id), actionItems: actionItems.length, tasksCreated: actionItems.filter((a) => a.taskId).length },
    });
    return { meetingId, title: meeting.title, minutes: parsed.minutes, actionItems, transcript };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 1000);
    await db
      .update(agentMeetings)
      .set({ status: "failed", transcriptJson: transcript, error: msg, completedAt: new Date() })
      .where(eq(agentMeetings.id, meetingId));
    throw err;
  }
}

export async function cancelMeeting(workspaceId: string, meetingId: string, actor: string) {
  const m = await getMeeting(workspaceId, meetingId);
  if (!m) throw new Error("Meeting not found.");
  if (m.status !== "scheduled") throw new Error(`Only scheduled meetings can be cancelled (this one is ${m.status}).`);
  await requireDb().update(agentMeetings).set({ status: "cancelled" }).where(eq(agentMeetings.id, meetingId));
  await withWorkspaceScope(workspaceId).auditLogs.insert({ actor, action: "MEETING_CANCELLED", target: m.title, metadata: { meetingId } });
}

/** Called by pm-worker every minute: runs scheduled meetings whose time has come. */
export async function runDueMeetings(): Promise<number> {
  const db = getMysqlDb();
  if (!db) return 0;
  const due = await db
    .select()
    .from(agentMeetings)
    .where(and(eq(agentMeetings.status, "scheduled"), lte(agentMeetings.scheduledFor, new Date())))
    .limit(5);
  let ran = 0;
  for (const m of due) {
    try {
      await runMeeting(m.workspaceId, m.id, { actor: "Jarvis (scheduled meeting)", createTasks: true });
      ran++;
    } catch (err) {
      console.error(`[pm-worker] Scheduled meeting ${m.id} failed: ${(err as Error).message}`);
    }
  }
  return ran;
}

// ─────────────────────────── Company management helpers ───────────────────────────

export async function createDepartment(workspaceId: string, input: { name: string; purpose: string; actor: string }) {
  const tenant = withWorkspaceScope(workspaceId);
  const quota = await enforceDepartmentQuota(workspaceId);
  if (!quota.allowed) throw new Error(quota.error);
  const existing = await tenant.departments.list();
  if (existing.some((d) => d.name.toLowerCase() === input.name.trim().toLowerCase())) {
    throw new Error(`A department named "${input.name}" already exists.`);
  }
  const colors = ["indigo", "cyan", "teal", "emerald", "violet", "amber"];
  const dept = await tenant.departments.create({
    id: `dept-${crypto.randomBytes(4).toString("hex")}`,
    name: input.name.trim().slice(0, 120),
    purpose: input.purpose.trim().slice(0, 500) || input.name,
    paused: false,
    dailyTokenLimit: 900_000,
    monthlyBudgetUsd: 300,
    roomColor: colors[existing.length % colors.length],
  });
  await tenant.auditLogs.insert({ actor: input.actor, action: "DEPARTMENT_CREATED", target: dept.name, metadata: { departmentId: dept.id, via: "jarvis" } });
  return dept;
}

export async function hireAgent(
  workspaceId: string,
  input: {
    name: string;
    role: string;
    departmentId: string;
    model?: string;
    level?: "Junior" | "Senior" | "Lead";
    purpose: string;
    job: string;
    kpis?: string[];
    boundaries?: string[];
    actor: string;
  }
) {
  const tenant = withWorkspaceScope(workspaceId);
  const quota = await enforceAgentQuota(workspaceId);
  if (!quota.allowed) throw new Error(quota.error);
  const dept = await tenant.departments.getById(input.departmentId);
  if (!dept) throw new Error(`Department ${input.departmentId} not found.`);
  const jarvis = await resolveJarvisModel(workspaceId);
  // Only models the workspace's connected providers really expose (live catalog).
  const model =
    input.model && (await isModelAvailable(workspaceId, input.model).catch(() => false)) ? input.model : jarvis?.model ?? "claude-sonnet-4-6";
  const agentId = `ag-${crypto.randomBytes(4).toString("hex")}`;
  const level = input.level ?? "Senior";
  const promptConfig5Layer = {
    layer1Identity: `${input.name} - ${input.role} (${level})`,
    layer2Purpose: input.purpose.slice(0, 1000),
    layer3JobAndKpis: { job: input.job.slice(0, 2000), kpis: (input.kpis ?? []).slice(0, 10).map((k) => k.slice(0, 200)) },
    layer4Boundaries: (input.boundaries ?? ["Never merge to main or deploy without owner approval", "Never expose secrets"]).slice(0, 10),
    layer5ToolsAndRuntime: [],
  };
  const agent = await tenant.agents.create({
    id: agentId,
    departmentId: dept.id,
    name: input.name.trim().slice(0, 120),
    role: input.role.trim().slice(0, 120),
    model,
    credentialSource: "auto",
    level,
    status: "idle",
    dailyTokenLimit: 450_000,
    score: null,
    promptConfig5Layer,
    memory: [{ id: `mem-${crypto.randomBytes(3).toString("hex")}`, key: "Brief initialized", value: input.purpose.slice(0, 300), updatedAt: new Date().toISOString() }],
  });
  await tenant.agentVersions.create({
    id: `${agentId}-v1`,
    agentId,
    version: "v1.0.0",
    summary: "Initial brief (hired by Jarvis)",
    score: null,
    snapshotJson: { model, promptConfig5Layer },
    active: true,
  });
  await tenant.firewallPolicies.upsert({
    agentId,
    toolsAllow: ["read_file", "patch_file", "search_code", "run_tests", "exec_command"],
    toolsHold: ["git_merge_main", "deploy_staging", "modify_billing"],
    toolsDeny: ["rm_rf_root", "exfiltrate_secrets", "deploy_prod_unapproved"],
    domainAllowlist: ["github.com", "api.anthropic.com", "api.openai.com"],
    stepsPerRun: 25,
    tokensPerRun: 120_000,
    runsPerHour: 30,
  });
  await tenant.auditLogs.insert({ actor: input.actor, action: "AGENT_CREATED", target: `${agent.name} (${model})`, metadata: { agentId, departmentId: dept.id, via: "jarvis" } });
  return agent;
}

export async function startTask(workspaceId: string, taskId: string, actor: string) {
  const tenant = withWorkspaceScope(workspaceId);
  const task = await tenant.projectTasks.getById(taskId);
  if (!task) throw new Error(`Task ${taskId} not found.`);
  const ws = await tenant.workspace.get();
  if (ws?.companyPaused) throw new Error("Workspace Emergency Off is active.");
  await tenant.projectTasks.update(task.id, { kanbanStage: "in_progress", branchName: `agent/${task.id}` });
  try {
    const q = await enqueueTaskExecution({ workspaceId, projectId: task.projectId, taskId: task.id, triggeredBy: actor });
    return { taskId: task.id, jobId: q.jobId, transport: q.transport };
  } catch (err) {
    await tenant.projectTasks.update(task.id, { kanbanStage: task.kanbanStage }).catch(() => {});
    throw err;
  }
}
