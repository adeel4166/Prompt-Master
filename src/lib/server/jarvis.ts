import crypto from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { executeModelCall, isAIGatewayError, type ModelImageInput } from "./ai-gateway";
import { getMysqlDb } from "./db";
import { loadAttachmentsForModel } from "./jarvis-attachments";
import {
  auditAgent,
  auditDepartment,
  cancelMeeting,
  createDepartment,
  createMeeting,
  getMeeting,
  hireAgent,
  issueDirective,
  listDirectives,
  listMeetings,
  messageAgent,
  resolveJarvisModel,
  revokeDirective,
  runMeeting,
  startTask,
} from "./jarvis-ceo";
import { jarvisMemories, jarvisMessages, type JarvisAttachmentRefJson } from "./schema";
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
  attachments?: JarvisAttachmentRefJson[];
  messageId?: string;
  /** Notes Jarvis saved to its long-term memory while answering. */
  remembered?: string[];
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

export interface AskJarvisOptions {
  /** Signed-in user: enables the persistent per-user conversation and file attachments. */
  userId?: string;
  /** Used when there is no userId (e.g. Discord): conversation supplied by the caller. */
  history?: JarvisHistoryTurn[];
  attachmentIds?: string[];
  /** Live progress for streaming clients: reply text as it is written, and tool activity. */
  onEvent?: (ev: JarvisStreamEvent) => void;
}

export type JarvisStreamEvent = { type: "delta"; text: string } | { type: "status"; text: string };

const HIDDEN_TAGS = ["tool_calls", "memory"] as const;

/**
 * Turns the model's raw streamed text into what the user may see and hear: <tool_calls> and
 * <memory> blocks are removed, and a partial "<memo…" is held back until it is clear whether it
 * starts a hidden block.
 */
class VisibleTextStream {
  private buf = "";
  private inside: string | null = null;
  emittedAny = false;
  constructor(private readonly emit: (text: string) => void) {}

  push(text: string) {
    this.buf += text;
    this.drain(false);
  }

  end() {
    this.drain(true);
  }

  private out(text: string) {
    if (!text) return;
    this.emittedAny = true;
    this.emit(text);
  }

  private drain(final: boolean) {
    while (this.buf) {
      if (this.inside) {
        const close = `</${this.inside}>`;
        const i = this.buf.toLowerCase().indexOf(close);
        if (i < 0) {
          this.buf = final ? "" : this.buf.slice(-(close.length - 1));
          return;
        }
        this.buf = this.buf.slice(i + close.length);
        this.inside = null;
        continue;
      }
      const lt = this.buf.indexOf("<");
      if (lt < 0) {
        this.out(this.buf);
        this.buf = "";
        return;
      }
      if (lt > 0) {
        this.out(this.buf.slice(0, lt));
        this.buf = this.buf.slice(lt);
      }
      const lower = this.buf.toLowerCase();
      const tag = HIDDEN_TAGS.find((t) => lower.startsWith(`<${t}>`));
      if (tag) {
        this.inside = tag;
        this.buf = this.buf.slice(tag.length + 2);
        continue;
      }
      if (!final && HIDDEN_TAGS.some((t) => `<${t}>`.startsWith(lower))) return;
      this.out("<");
      this.buf = this.buf.slice(1);
    }
  }
}

// ─────────────────────────── Persistent conversation ───────────────────────────

export async function loadJarvisConversation(workspaceId: string, userId: string, limit = 60) {
  const d = getMysqlDb();
  if (!d) return [];
  const rows = await d
    .select()
    .from(jarvisMessages)
    .where(and(eq(jarvisMessages.workspaceId, workspaceId), eq(jarvisMessages.userId, userId)))
    .orderBy(desc(jarvisMessages.createdAt))
    .limit(limit);
  return rows.reverse();
}

export async function clearJarvisConversation(workspaceId: string, userId: string) {
  const d = getMysqlDb();
  if (!d) return;
  await d.delete(jarvisMessages).where(and(eq(jarvisMessages.workspaceId, workspaceId), eq(jarvisMessages.userId, userId)));
}

// ─────────────────────────── Long-term memory ───────────────────────────

const MAX_MEMORIES = 80;

export async function listJarvisMemories(workspaceId: string, userId: string) {
  const d = getMysqlDb();
  if (!d) return [];
  const rows = await d
    .select()
    .from(jarvisMemories)
    .where(and(eq(jarvisMemories.workspaceId, workspaceId), eq(jarvisMemories.userId, userId)))
    .orderBy(desc(jarvisMemories.createdAt))
    .limit(MAX_MEMORIES);
  return rows.reverse().map((r) => ({ id: r.id, content: r.content, source: r.source, createdAt: r.createdAt.toISOString() }));
}

export async function addJarvisMemory(workspaceId: string, userId: string, content: string, source: "jarvis" | "user") {
  const d = getMysqlDb();
  const clean = content.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!d || clean.length < 3) return null;
  const existing = await listJarvisMemories(workspaceId, userId);
  const dup = existing.find((m) => m.content.toLowerCase() === clean.toLowerCase());
  if (dup) return dup.id;
  const id = crypto.randomUUID();
  await d.insert(jarvisMemories).values({ id, workspaceId, userId, content: clean, source });
  // Keep the newest MAX_MEMORIES facts.
  if (existing.length >= MAX_MEMORIES) {
    const drop = existing.slice(0, existing.length - MAX_MEMORIES + 1);
    for (const m of drop) {
      await d.delete(jarvisMemories).where(and(eq(jarvisMemories.id, m.id), eq(jarvisMemories.workspaceId, workspaceId)));
    }
  }
  return id;
}

export async function deleteJarvisMemory(workspaceId: string, userId: string, memoryId: string | "all") {
  const d = getMysqlDb();
  if (!d) return;
  const scope = and(eq(jarvisMemories.workspaceId, workspaceId), eq(jarvisMemories.userId, userId));
  await d.delete(jarvisMemories).where(memoryId === "all" ? scope : and(scope, eq(jarvisMemories.id, memoryId)));
}

/** Pulls <memory>...</memory> notes out of a reply (Jarvis writes them to remember lasting facts). */
function extractMemoryTags(text: string): { clean: string; notes: string[] } {
  const notes: string[] = [];
  const clean = text
    .replace(/<memory>([\s\S]*?)<\/memory>/gi, (_m, note: string) => {
      const n = note.trim();
      if (n) notes.push(n);
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { clean, notes: notes.slice(0, 5) };
}

async function saveTurn(row: Omit<typeof jarvisMessages.$inferInsert, "id">): Promise<string> {
  const id = crypto.randomUUID();
  const d = getMysqlDb();
  if (d) await d.insert(jarvisMessages).values({ id, ...row });
  return id;
}

// ─────────────────────────── Tools ───────────────────────────

interface ToolCtx {
  workspaceId: string;
  actor: string;
  userId?: string;
}

interface ToolResult {
  ok: boolean;
  result: string;
  action?: JarvisExecutedAction;
  link?: { label: string; href: string };
}

const zid = z.string().min(1).max(64);
const TOOL_SCHEMAS = {
  audit_agent: z.object({ agentId: zid }),
  audit_department: z.object({ departmentId: zid }),
  list_tasks: z.object({
    agentId: zid.optional(),
    projectId: zid.optional(),
    stage: z.enum(["backlog", "in_progress", "in_review", "done"]).optional(),
  }),
  assign_task: z.object({
    title: z.string().min(3).max(190),
    description: z.string().max(4000).optional(),
    agentId: zid.optional(),
    projectId: zid.optional(),
    priority: z.enum(["low", "medium", "high", "critical"]).optional(),
    start: z.boolean().optional(),
  }),
  update_task: z.object({
    taskId: zid,
    stage: z.enum(["backlog", "in_progress", "in_review", "done"]).optional(),
    priority: z.enum(["low", "medium", "high", "critical"]).optional(),
    agentId: zid.nullable().optional(),
  }),
  start_task: z.object({ taskId: zid }),
  message_agent: z.object({ agentId: zid, message: z.string().min(1).max(4000) }),
  agents_talk: z.object({ fromAgentId: zid, toAgentId: zid, message: z.string().min(1).max(4000) }),
  hold_meeting: z.object({
    title: z.string().min(2).max(200),
    agenda: z.string().min(2).max(4000),
    agentIds: z.array(zid).max(8).optional(),
    departmentId: zid.optional(),
    scheduledFor: z.string().max(40).optional(),
    rounds: z.number().int().min(1).max(2).optional(),
    createTasks: z.boolean().optional(),
  }),
  get_meeting: z.object({ meetingId: zid }),
  cancel_meeting: z.object({ meetingId: zid }),
  issue_directive: z.object({
    scope: z.enum(["company", "department", "agent"]),
    targetId: zid.optional(),
    text: z.string().min(3).max(1000),
  }),
  revoke_directive: z.object({ directiveId: zid }),
  set_agent_status: z.object({ agentId: zid, action: z.enum(["pause", "resume"]) }),
  set_department_paused: z.object({ departmentId: zid, paused: z.boolean() }),
  create_department: z.object({ name: z.string().min(2).max(120), purpose: z.string().min(2).max(500) }),
  hire_agent: z.object({
    name: z.string().min(2).max(120),
    role: z.string().min(2).max(120),
    departmentId: zid,
    level: z.preprocess(
      (v) => (typeof v === "string" ? (["Junior", "Senior", "Lead"].find((l) => l.toLowerCase() === v.toLowerCase()) ?? "Senior") : v),
      z.enum(["Junior", "Senior", "Lead"]).optional()
    ),
    model: z.string().max(64).optional(),
    purpose: z.string().min(3).max(1000),
    job: z.string().min(3).max(2000),
    kpis: z.array(z.string().max(200)).max(10).optional(),
  }),
  emergency_pause: z.object({}),
  resume_company: z.object({}),
  forget_memory: z.object({ memoryId: zid }),
} as const;
type ToolName = keyof typeof TOOL_SCHEMAS;

const TOOL_DOCS = `
audit_agent {agentId} - full performance audit of one agent (tasks, runs, usage, HR scores, messages).
audit_department {departmentId} - audit a department (members, task pipeline, spend).
list_tasks {agentId?, projectId?, stage?} - list project tasks.
assign_task {title, description?, agentId?, projectId?, priority?, start?} - create a task and assign it to an agent. start=true also launches the coding pipeline (needs a project with a GitHub repo).
update_task {taskId, stage?, priority?, agentId?} - move / re-prioritise / reassign a task.
start_task {taskId} - launch the Developer->QA->Reviewer pipeline for a task.
message_agent {agentId, message} - send an internal message to an agent and get its real reply.
agents_talk {fromAgentId, toAgentId, message} - have one agent ask another (agent-to-agent coordination); returns the reply.
hold_meeting {title, agenda, agentIds? or departmentId?, scheduledFor? (ISO date-time, future), rounds? (1-2), createTasks?} - convene agents now (they discuss for real and you get minutes + action items) or schedule it. createTasks=true turns action items into backlog tasks.
get_meeting {meetingId} / cancel_meeting {meetingId}
issue_directive {scope: company|department|agent, targetId?, text} - standing order that every targeted agent follows in its prompts.
revoke_directive {directiveId}
set_agent_status {agentId, action: pause|resume}
set_department_paused {departmentId, paused}
create_department {name, purpose}
hire_agent {name, role, departmentId, level?, model?, purpose, job, kpis?}
emergency_pause {} - freeze every agent in the company. resume_company {} - lift it.
forget_memory {memoryId} - delete one of your long-term memory notes (ids are listed under "Your long-term memory").`;

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

async function runTool(ctx: ToolCtx, name: ToolName, rawArgs: unknown): Promise<ToolResult> {
  const parsed = TOOL_SCHEMAS[name].safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      result: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
    };
  }
  const args = parsed.data as Record<string, unknown>;
  const str = (k: string) => args[k] as string;
  const tenant = withWorkspaceScope(ctx.workspaceId);
  const actor = `Jarvis CEO (for ${ctx.actor})`;
  const ok = (
    result: string,
    label: string,
    detail = "",
    link?: ToolResult["link"],
    status: JarvisExecutedAction["status"] = "success"
  ): ToolResult => ({ ok: true, result, action: { tool: name, label, status, detail: detail || short(result, 140) }, link });

  switch (name) {
    case "audit_agent": {
      const r = await auditAgent(ctx.workspaceId, str("agentId"));
      return ok(r, "Audited agent", r.split("\n")[0].replace("AUDIT: ", ""), { label: "Open agent", href: `/app/agents/${str("agentId")}` }, "info");
    }
    case "audit_department": {
      const r = await auditDepartment(ctx.workspaceId, str("departmentId"));
      return ok(r, "Audited department", r.split("\n")[0].replace("AUDIT: ", ""), { label: "Open departments", href: "/app/departments" }, "info");
    }
    case "list_tasks": {
      let tasks = await tenant.projectTasks.list(args.projectId as string | undefined);
      if (args.agentId) tasks = tasks.filter((t) => t.assignedAgentId === args.agentId);
      if (args.stage) tasks = tasks.filter((t) => t.kanbanStage === args.stage);
      const ags = await tenant.agents.list();
      const lines = tasks
        .slice(0, 40)
        .map(
          (t) =>
            `${t.id} [${t.kanbanStage}/${t.priority}] ${t.title} -> ${ags.find((a) => a.id === t.assignedAgentId)?.name ?? "unassigned"}${t.prUrl ? ` PR ${t.prUrl}` : ""}`
        );
      return ok(lines.length ? lines.join("\n") : "No tasks match.", `Listed ${tasks.length} task(s)`, "", { label: "Open projects", href: "/app/projects" }, "info");
    }
    case "assign_task": {
      const projs = await tenant.projects.list();
      if (projs.length === 0) {
        return {
          ok: false,
          result: "No project exists yet. Tasks belong to a project; ask the user to create one in Projects (coding work needs a GitHub repo).",
        };
      }
      const project = args.projectId ? projs.find((p) => p.id === args.projectId) : projs[0];
      if (!project) return { ok: false, result: `Project ${str("projectId")} not found.` };
      let agentName = "unassigned";
      if (args.agentId) {
        const a = await tenant.agents.getById(str("agentId"));
        if (!a) return { ok: false, result: `Agent ${str("agentId")} not found.` };
        agentName = a.name;
      }
      const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;
      await tenant.projectTasks.create({
        id: taskId,
        projectId: project.id,
        title: str("title").slice(0, 190),
        description: ((args.description as string | undefined) ?? "").slice(0, 4000) || `Assigned by Jarvis on behalf of ${ctx.actor}.`,
        kanbanStage: "backlog",
        priority: (args.priority as "low" | "medium" | "high" | "critical" | undefined) ?? "medium",
        assignedAgentId: (args.agentId as string | undefined) ?? null,
        branchName: null,
        prNumber: null,
        prUrl: null,
        qualityGateStatus: null,
        evidenceIds: [],
        reworkCount: 0,
      });
      await tenant.auditLogs.insert({
        actor,
        action: "jarvis.task.create",
        target: short(str("title"), 80),
        metadata: { taskId, projectId: project.id, agentId: args.agentId ?? null },
      });
      let started = "";
      if (args.start) {
        try {
          const s = await startTask(ctx.workspaceId, taskId, actor);
          started = ` Pipeline started (job ${s.jobId}).`;
        } catch (err) {
          started = ` Could not start the pipeline: ${(err as Error).message}`;
        }
      }
      return ok(
        `Created task ${taskId} "${str("title")}" in project ${project.name}, assigned to ${agentName}.${started}`,
        `Assigned task to ${agentName}`,
        short(str("title")),
        { label: "Open projects", href: "/app/projects" }
      );
    }
    case "update_task": {
      const task = await tenant.projectTasks.getById(str("taskId"));
      if (!task) return { ok: false, result: `Task ${str("taskId")} not found.` };
      const patch: { kanbanStage?: "backlog" | "in_progress" | "in_review" | "done"; priority?: "low" | "medium" | "high" | "critical"; assignedAgentId?: string | null } = {};
      if (args.stage) patch.kanbanStage = args.stage as typeof patch.kanbanStage;
      if (args.priority) patch.priority = args.priority as typeof patch.priority;
      if (args.agentId !== undefined) {
        if (args.agentId && !(await tenant.agents.getById(str("agentId")))) return { ok: false, result: `Agent ${str("agentId")} not found.` };
        patch.assignedAgentId = (args.agentId as string | null) ?? null;
      }
      if (Object.keys(patch).length === 0) return { ok: false, result: "Nothing to update." };
      await tenant.projectTasks.update(task.id, patch);
      await tenant.auditLogs.insert({ actor, action: "jarvis.task.update", target: task.title.slice(0, 80), metadata: { taskId: task.id, patch } });
      return ok(`Updated task ${task.id}: ${JSON.stringify(patch)}`, "Updated task", short(task.title));
    }
    case "start_task": {
      const s = await startTask(ctx.workspaceId, str("taskId"), actor);
      return ok(`Pipeline started for ${s.taskId} (job ${s.jobId}, ${s.transport}).`, "Started task pipeline", s.taskId, {
        label: "Open projects",
        href: "/app/projects",
      });
    }
    case "message_agent": {
      const r = await messageAgent(ctx.workspaceId, {
        toAgentId: str("agentId"),
        message: str("message"),
        from: { kind: "jarvis", name: "Jarvis" },
        actor,
      });
      return {
        ok: r.ok,
        result: `${r.agentName} replied: ${r.reply}`,
        action: { tool: name, label: `Messaged ${r.agentName}`, status: r.ok ? "success" : "blocked", detail: short(r.reply, 140) },
        link: { label: "Open agent comms", href: "/app/jarvis/comms" },
      };
    }
    case "agents_talk": {
      if (args.fromAgentId === args.toAgentId) return { ok: false, result: "An agent cannot message itself." };
      const from = await tenant.agents.getById(str("fromAgentId"));
      if (!from) return { ok: false, result: `Agent ${str("fromAgentId")} not found.` };
      const r = await messageAgent(ctx.workspaceId, {
        toAgentId: str("toAgentId"),
        message: str("message"),
        from: { kind: "agent", id: from.id, name: from.name },
        actor,
      });
      return {
        ok: r.ok,
        result: `${from.name} asked ${r.agentName}: "${str("message")}". ${r.agentName} replied: ${r.reply}`,
        action: { tool: name, label: `${from.name} → ${r.agentName}`, status: r.ok ? "success" : "blocked", detail: short(r.reply, 140) },
        link: { label: "Open agent comms", href: "/app/jarvis/comms" },
      };
    }
    case "hold_meeting": {
      let when: Date | null = null;
      if (args.scheduledFor) {
        const t = Date.parse(str("scheduledFor"));
        if (Number.isNaN(t)) return { ok: false, result: `scheduledFor "${str("scheduledFor")}" is not a valid ISO date-time.` };
        when = new Date(t);
      }
      const m = await createMeeting(ctx.workspaceId, {
        title: str("title"),
        agenda: str("agenda"),
        agentIds: args.agentIds as string[] | undefined,
        departmentId: (args.departmentId as string | undefined) ?? null,
        scheduledFor: when,
        createdBy: actor,
        createdByUserId: ctx.userId ?? null,
      });
      if (m.scheduledFor) {
        return ok(
          `Meeting ${m.id} scheduled for ${m.scheduledFor.toISOString()} with ${m.participantIds.length} agent(s). It runs automatically; minutes appear in Jarvis → Meetings.`,
          "Scheduled meeting",
          `${str("title")} · ${m.scheduledFor.toISOString()}`,
          { label: "Open meetings", href: "/app/jarvis/meetings" }
        );
      }
      const r = await runMeeting(ctx.workspaceId, m.id, {
        actor,
        rounds: args.rounds as number | undefined,
        createTasks: Boolean(args.createTasks),
      });
      const items = r.actionItems
        .map((a) => `- ${a.title} (owner: ${a.ownerName ?? "unassigned"}${a.taskId ? `, task ${a.taskId}` : ""})`)
        .join("\n");
      return ok(
        `Meeting ${m.id} completed.\nMinutes:\n${r.minutes}\nAction items:\n${items || "none"}`,
        "Held meeting",
        `${str("title")} · ${r.actionItems.length} action item(s)`,
        { label: "Open meeting minutes", href: "/app/jarvis/meetings" }
      );
    }
    case "get_meeting": {
      const m = await getMeeting(ctx.workspaceId, str("meetingId"));
      if (!m) return { ok: false, result: "Meeting not found." };
      return ok(
        `${m.title} [${m.status}]${m.scheduledFor ? ` scheduled ${m.scheduledFor.toISOString()}` : ""}\nMinutes: ${m.minutes ?? m.error ?? "not available yet"}\nAction items: ${
          m.actionItemsJson.map((a) => `${a.title} (${a.ownerName ?? "unassigned"})`).join("; ") || "none"
        }`,
        "Loaded meeting",
        m.title,
        undefined,
        "info"
      );
    }
    case "cancel_meeting": {
      await cancelMeeting(ctx.workspaceId, str("meetingId"), actor);
      return ok("Meeting cancelled.", "Cancelled meeting", str("meetingId"));
    }
    case "issue_directive": {
      if (args.scope !== "company" && !args.targetId) return { ok: false, result: "targetId is required for department/agent directives." };
      const d = await issueDirective(ctx.workspaceId, {
        scope: args.scope as "company" | "department" | "agent",
        targetId: (args.targetId as string | undefined) ?? null,
        text: str("text"),
        createdBy: actor,
      });
      return ok(`Directive ${d.id} is now active for ${d.targetName}: "${d.text}"`, `Directive → ${d.targetName}`, short(d.text), {
        label: "Open directives",
        href: "/app/jarvis/directives",
      });
    }
    case "revoke_directive": {
      const d = await revokeDirective(ctx.workspaceId, str("directiveId"), actor);
      return ok(`Directive revoked: "${d.text}"`, "Revoked directive", short(d.text));
    }
    case "set_agent_status": {
      const a = await tenant.agents.getById(str("agentId"));
      if (!a) return { ok: false, result: `Agent ${str("agentId")} not found.` };
      const status = args.action === "pause" ? "stopped" : "idle";
      await tenant.agents.update(a.id, { status });
      await tenant.auditLogs.insert({ actor, action: `jarvis.agent.${str("action")}`, target: a.name, metadata: { agentId: a.id } });
      return ok(
        `${a.name} is now ${status === "stopped" ? "paused" : "active (idle, ready for work)"}.`,
        `${args.action === "pause" ? "Paused" : "Resumed"} ${a.name}`,
        a.role,
        { label: `Open ${a.name}`, href: `/app/agents/${a.id}` }
      );
    }
    case "set_department_paused": {
      const d = await tenant.departments.getById(str("departmentId"));
      if (!d) return { ok: false, result: `Department ${str("departmentId")} not found.` };
      await tenant.departments.update(d.id, { paused: Boolean(args.paused) });
      await tenant.agents.setStatusByDepartment(d.id, args.paused ? "stopped" : "idle");
      await tenant.auditLogs.insert({
        actor,
        action: args.paused ? "jarvis.department.pause" : "jarvis.department.resume",
        target: d.name,
        metadata: { departmentId: d.id },
      });
      return ok(
        `${d.name} department ${args.paused ? "paused (all its agents stopped)" : "resumed"}.`,
        `${args.paused ? "Paused" : "Resumed"} ${d.name}`,
        "",
        undefined,
        args.paused ? "blocked" : "success"
      );
    }
    case "create_department": {
      const d = await createDepartment(ctx.workspaceId, { name: str("name"), purpose: str("purpose"), actor });
      return ok(`Created department ${d.name} (id ${d.id}).`, `Created ${d.name} department`, d.purpose, { label: "Open departments", href: "/app/departments" });
    }
    case "hire_agent": {
      const a = await hireAgent(ctx.workspaceId, {
        name: str("name"),
        role: str("role"),
        departmentId: str("departmentId"),
        level: args.level as "Junior" | "Senior" | "Lead" | undefined,
        model: args.model as string | undefined,
        purpose: str("purpose"),
        job: str("job"),
        kpis: args.kpis as string[] | undefined,
        actor,
      });
      return ok(`Hired ${a.name} as ${a.role} (id ${a.id}, model ${a.model}).`, `Hired ${a.name}`, a.role, { label: `Open ${a.name}`, href: `/app/agents/${a.id}` });
    }
    case "emergency_pause": {
      await tenant.workspace.update({ companyPaused: true });
      await tenant.auditLogs.insert({ actor, action: "jarvis.emergency_off", target: ctx.workspaceId, metadata: {} });
      return ok("Emergency Off engaged: all autonomous agent work is frozen.", "Emergency Off engaged", "", { label: "Open Security & Audit", href: "/app/audit" }, "blocked");
    }
    case "forget_memory": {
      if (!ctx.userId) return { ok: false, result: "Memory is only available in the signed-in web chat." };
      await deleteJarvisMemory(ctx.workspaceId, ctx.userId, str("memoryId"));
      return ok("Memory note deleted.", "Forgot a memory note");
    }
    case "resume_company": {
      await tenant.workspace.update({ companyPaused: false });
      await tenant.auditLogs.insert({ actor, action: "jarvis.emergency_resume", target: ctx.workspaceId, metadata: {} });
      return ok("Emergency freeze lifted; operations resumed.", "Operations restored");
    }
  }
}

function parseToolCalls(text: string): { calls: { tool: string; args: unknown }[]; rest: string; malformed: boolean } | null {
  const m = text.match(/<tool_calls>\s*([\s\S]*?)\s*<\/tool_calls>/i);
  if (!m) return null;
  let body = m[1].trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  if (body.startsWith("{")) body = `[${body}]`;
  const rest = text.replace(m[0], "").trim();
  try {
    const arr = JSON.parse(body) as { tool?: string; name?: string; args?: unknown; arguments?: unknown }[];
    if (!Array.isArray(arr)) return { calls: [], rest, malformed: true };
    const calls = arr
      .filter((c) => c && typeof (c.tool ?? c.name) === "string")
      .slice(0, 6)
      .map((c) => ({ tool: String(c.tool ?? c.name), args: c.args ?? c.arguments ?? {} }));
    return { calls, rest, malformed: false };
  } catch {
    return { calls: [], rest, malformed: true };
  }
}

// ─────────────────────────── Prompt ───────────────────────────

async function buildLiveContext(workspaceId: string) {
  const tenant = withWorkspaceScope(workspaceId);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const [ws, depts, ags, apprs, qs, projs, tasks, directives, meetings, logs] = await Promise.all([
    tenant.workspace.get(),
    tenant.departments.list(),
    tenant.agents.list(),
    tenant.approvals.list(),
    tenant.humanQuestions.list(),
    tenant.projects.list(),
    tenant.projectTasks.list(),
    listDirectives(workspaceId).catch(() => []),
    listMeetings(workspaceId, 10).catch(() => []),
    tenant.usageLogs.list({ since: monthStart }),
  ]);
  const pending = apprs.filter((a) => a.status === "pending");
  const apiSpend = logs.filter((l) => l.authMethod === "api_key").reduce((s, l) => s + l.costUsd, 0);
  const openTasks = tasks.filter((t) => t.kanbanStage !== "done");
  const agentName = (aid: string | null) => ags.find((a) => a.id === aid)?.name ?? "unassigned";

  const org = depts.length
    ? depts
        .map((d) => {
          const members = ags.filter((a) => a.departmentId === d.id);
          return `- ${d.name} (id ${d.id})${d.paused ? " [PAUSED]" : ""}: ${d.purpose.slice(0, 120)}\n${
            members.length
              ? members
                  .map((a) => `    - ${a.name} (id ${a.id}) - ${a.role}, ${a.level}, ${a.status}, score ${a.score ?? "n/a"}, model ${a.model}`)
                  .join("\n")
              : "    - (no agents yet)"
          }`;
        })
        .join("\n")
    : "- No departments or agents yet. If the user wants, offer to set the company up (create departments, hire agents).";

  const text = [
    `Company: ${ws?.name ?? "Workspace"} | plan ${ws?.plan ?? "?"} | Emergency Off: ${ws?.companyPaused ? "YES" : "no"} | now ${new Date().toISOString()}`,
    `Org chart:\n${org}`,
    `Projects: ${projs.map((p) => `${p.name} (id ${p.id}, repo ${p.repoFullName || "none"}, ${p.status})`).join("; ") || "none"}`,
    `Open tasks (${openTasks.length}): ${
      openTasks
        .slice(0, 25)
        .map((t) => `${t.id} [${t.kanbanStage}/${t.priority}] ${t.title} -> ${agentName(t.assignedAgentId)}`)
        .join(" | ") || "none"
    }`,
    `Approvals waiting for the owner: ${pending.length} (${pending.filter((a) => a.risk === "red").length} high-risk). ${pending
      .slice(0, 3)
      .map((a) => a.title)
      .join("; ")}`,
    `Human questions waiting: ${qs.filter((q) => q.status === "pending").length}`,
    `Active directives: ${directives.map((d) => `${d.id} [${d.scope}${d.targetId ? ` ${d.targetId}` : ""}] ${d.text.slice(0, 120)}`).join(" | ") || "none"}`,
    `Recent meetings: ${
      meetings.map((m) => `${m.id} "${m.title}" [${m.status}${m.scheduledFor ? ` @ ${m.scheduledFor.toISOString()}` : ""}]`).join(" | ") || "none"
    }`,
    `API spend this month: $${apiSpend.toFixed(2)} of $${ws?.monthlyBudgetUsd ?? 0} budget.`,
  ].join("\n");
  return { text, wsName: ws?.name ?? "the company", ags, depts };
}

function buildSystemPrompt(
  wsName: string,
  actor: string,
  live: string,
  memories: { id: string; content: string }[] | null
): string {
  const memoryBlock =
    memories === null
      ? []
      : [
          "",
          "Long-term memory - you keep notes across conversations and logins:",
          "- When the user tells you something worth remembering later (their name, role, preferences, goals, decisions, standing instructions, important company facts), add a short note at the END of your reply: <memory>User's name is Adeel; prefers Roman Urdu</memory>. One fact per tag, max 3 per reply. The tags are hidden from the user, so still answer normally.",
          "- Don't save small talk, secrets, passwords or API keys. If the user asks you to forget something, use forget_memory.",
          `Your long-term memory (${memories.length} notes):`,
          memories.length ? memories.map((m) => `- [${m.id}] ${m.content}`).join("\n") : "- (nothing saved yet)",
        ];
  return [
    `You are J.A.R.V.I.S., the AI CEO of the company "${wsName}" inside Prompt Master. ${actor} owns the company and you run it for them. The departments and AI agents below report to you: you oversee and audit them, assign work, hold meetings, issue directives and get agents to coordinate with each other.`,
    "",
    "How to reply:",
    "- Answer exactly what the user said, in the context of the conversation. Small talk gets a short natural reply - no status report unless asked.",
    "- Reply in the user's language and script (English, Urdu script, or Roman Urdu/Hinglish - match them). Plain conversational text: no Markdown bold, headings or tables; short '- ' lists only when useful. Be concise (usually 1-5 sentences): replies may be read aloud.",
    "- Use only the live company data below and tool results. Never invent agents, tasks, numbers, meeting outcomes or progress.",
    "- When the user shares files or screenshots, read them carefully and answer about their actual content.",
    "",
    "Tools - you can act on the company. To use tools, reply with ONLY a block like this (nothing else in that message):",
    '<tool_calls>[{"tool":"assign_task","args":{"title":"...","agentId":"ag-..."}}]</tool_calls>',
    "You then receive the results and write the final answer for the user (without tool_calls). Use exact IDs from the org chart. You may chain steps (max 6 calls per step).",
    "Ask for confirmation before emergency_pause, pausing a department, or hiring more than 2 agents at once, unless the user clearly ordered it. Report failures honestly.",
    "Approvals (merging PRs, deploys) are decided by the owner on the Approvals page; you cannot approve them.",
    `Available tools:${TOOL_DOCS}`,
    "",
    ...memoryBlock,
    "",
    "Live company data (read from the database just now):",
    live,
  ].join("\n");
}

// ─────────────────────────── Main entry ───────────────────────────

/**
 * Jarvis CEO handler used by POST /api/jarvis/chat (web, per-user persistent) and the Discord bot.
 * Runs a real tool loop on whichever provider the workspace connected (API key or CLI subscription).
 */
export async function askJarvisForWorkspace(
  workspaceId: string,
  actor: string,
  message: string,
  historyOrOpts: JarvisHistoryTurn[] | AskJarvisOptions = []
): Promise<JarvisReplyResult> {
  const opts: AskJarvisOptions = Array.isArray(historyOrOpts) ? { history: historyOrOpts } : historyOrOpts;
  const executedActions: JarvisExecutedAction[] = [];
  let actionLink: { label: string; href: string } | undefined;
  let telemetry: JarvisReplyResult["telemetry"] = {
    provider: "none",
    model: "none",
    authMethod: "none",
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    runtimeMs: 0,
    liveSdkUsed: false,
  };

  // Conversation memory: persisted per user, or supplied by the caller.
  let history: JarvisHistoryTurn[] = opts.history ?? [];
  if (opts.userId) {
    const rows = await loadJarvisConversation(workspaceId, opts.userId, 30);
    history = rows.map((r) => ({
      role: r.role,
      content: r.attachmentsJson?.length ? `${r.content}\n[shared files: ${r.attachmentsJson.map((a) => a.name).join(", ")}]` : r.content,
    }));
  }

  // Attachments: only the signed-in uploader's own files.
  let attachmentRefs: JarvisAttachmentRefJson[] = [];
  let images: ModelImageInput[] = [];
  let attachmentText = "";
  if (opts.userId && opts.attachmentIds?.length) {
    const loaded = await loadAttachmentsForModel(workspaceId, opts.userId, opts.attachmentIds);
    attachmentRefs = loaded.refs;
    images = loaded.images;
    attachmentText = loaded.textContext;
  }

  if (opts.userId) {
    await saveTurn({
      workspaceId,
      userId: opts.userId,
      role: "user",
      content: message,
      attachmentsJson: attachmentRefs,
      actionsJson: [],
      telemetryJson: null,
    });
  }

  const finish = async (rawReply: string): Promise<JarvisReplyResult> => {
    const { clean, notes } = extractMemoryTags(rawReply);
    const reply = clean || (notes.length ? "Noted." : rawReply);
    const remembered: string[] = [];
    if (opts.userId && notes.length) {
      for (const n of notes) {
        const id = await addJarvisMemory(workspaceId, opts.userId, n, "jarvis").catch(() => null);
        if (id) remembered.push(n);
      }
    }
    let messageId: string | undefined;
    if (opts.userId) {
      messageId = await saveTurn({
        workspaceId,
        userId: opts.userId,
        role: "assistant",
        content: reply,
        attachmentsJson: [],
        actionsJson: executedActions,
        telemetryJson: { ...telemetry, actionLink: actionLink ?? null },
      });
    }
    return {
      reply,
      spokenReply: reply.replace(/\s+/g, " ").trim().slice(0, 1500),
      actionLink,
      executedActions,
      suggestedFollowups: [],
      remembered,
      attachments: attachmentRefs,
      messageId,
      telemetry,
    };
  };

  const jarvisModel = await resolveJarvisModel(workspaceId);
  if (!jarvisModel) {
    executedActions.push({ tool: "ai_gateway.route", label: "No AI provider connected", status: "blocked", detail: "NO_PROVIDER_CONNECTED" });
    actionLink = { label: "Connect a provider", href: "/app/settings" };
    return finish(
      "I can't answer yet: no AI provider is connected for this workspace. Connect your Claude or ChatGPT subscription (CLI login) or an API key in Settings → AI Providers."
    );
  }

  const live = await buildLiveContext(workspaceId);
  const memories = opts.userId ? await listJarvisMemories(workspaceId, opts.userId).catch(() => []) : null;
  const system = buildSystemPrompt(live.wsName, actor, live.text, memories);
  const userMessage = attachmentText ? `${message}\n\nFiles shared with this message:\n${attachmentText}` : message;
  const agentIdForUsage = live.ags[0]?.id ?? "jarvis-ceo";
  const deptIdForUsage = live.depts[0]?.id ?? "dept-exec";

  const turns: JarvisHistoryTurn[] = [...history];
  let currentUser = userMessage;
  let currentImages = images;
  let reply = "";
  const ctx: ToolCtx = { workspaceId, actor, userId: opts.userId };
  const MAX_STEPS = 5;

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const onEvent = opts.onEvent;
      const visible = onEvent ? new VisibleTextStream((text) => onEvent({ type: "delta", text })) : null;
      const res = await executeModelCall({
        workspaceId,
        agentId: agentIdForUsage,
        departmentId: deptIdForUsage,
        actor,
        model: jarvisModel.model,
        systemPrompt: system,
        history: turns,
        skipSkillIndex: true,
        userMessage: currentUser,
        images: currentImages,
        preferredAuth: "auto",
        maxTokens: 1500,
        cliTimeoutMs: 180_000,
        onDelta: visible ? (t) => visible.push(t) : undefined,
      });
      visible?.end();
      telemetry = {
        provider: res.provider,
        model: res.model,
        authMethod: res.authMethod,
        inputTokens: telemetry.inputTokens + res.inputTokens,
        outputTokens: telemetry.outputTokens + res.outputTokens,
        costUsd: Number((telemetry.costUsd + res.costUsd).toFixed(5)),
        runtimeMs: telemetry.runtimeMs + res.runtimeMs,
        liveSdkUsed: true,
      };

      const parsed = parseToolCalls(res.text);
      if (!parsed || step === MAX_STEPS - 1 || (parsed.calls.length === 0 && !parsed.malformed)) {
        reply = (parsed ? parsed.rest : res.text).trim();
        break;
      }

      // Text written before a tool block was already shown and spoken; keep the final answer apart from it.
      if (opts.onEvent && visible?.emittedAny) opts.onEvent({ type: "delta", text: "\n\n" });
      if (opts.onEvent && parsed.calls.length) {
        opts.onEvent({ type: "status", text: `Working: ${Array.from(new Set(parsed.calls.map((c) => c.tool.replace(/_/g, " ")))).join(", ")}…` });
      }
      const results: string[] = [];
      if (parsed.malformed) results.push("Your <tool_calls> block was not valid JSON. Re-send it as a JSON array, or answer without tools.");
      for (const call of parsed.calls) {
        if (!(call.tool in TOOL_SCHEMAS)) {
          results.push(`${call.tool}: unknown tool.`);
          continue;
        }
        try {
          const r = await runTool(ctx, call.tool as ToolName, call.args);
          results.push(`${call.tool}: ${r.ok ? "OK" : "FAILED"}\n${r.result}`);
          if (r.action) executedActions.push(r.action);
          else if (!r.ok) executedActions.push({ tool: call.tool, label: `${call.tool} failed`, status: "blocked", detail: short(r.result, 140) });
          if (r.link) actionLink = r.link;
        } catch (err) {
          const msg = (err as Error).message;
          results.push(`${call.tool}: FAILED\n${msg}`);
          executedActions.push({ tool: call.tool, label: `${call.tool} failed`, status: "blocked", detail: short(msg, 140) });
        }
      }
      // Feed results back; the next step either calls more tools or answers the user.
      turns.push({ role: "user", content: currentUser });
      turns.push({ role: "assistant", content: res.text });
      currentUser = `TOOL RESULTS (from the system, not the user):\n${results.join("\n\n")}\n\nNow either call more tools or give the user your final answer about what was done (in their language, no tool_calls).`;
      currentImages = [];
    }
  } catch (err) {
    const msg = (err as Error).message;
    executedActions.push({
      tool: "ai_gateway.call",
      label: "Model call failed",
      status: "blocked",
      detail: isAIGatewayError(err) ? err.code : "ERROR",
    });
    telemetry = { ...telemetry, provider: jarvisModel.provider, model: jarvisModel.model };
    const done = executedActions.length - 1;
    return finish(
      done > 0
        ? `I completed ${done} action(s) but then lost the connection to the ${jarvisModel.provider} model: ${msg}`
        : `I couldn't get a response from the ${jarvisModel.provider} model: ${msg}`
    );
  }

  if (!reply) reply = executedActions.length ? `Done: ${executedActions.map((a) => a.label).join(", ")}.` : "(no reply)";
  return finish(reply);
}

export async function listJarvisConversationForClient(workspaceId: string, userId: string) {
  const rows = await loadJarvisConversation(workspaceId, userId, 80);
  return rows.map((r) => {
    const tel = (r.telemetryJson ?? null) as (Record<string, unknown> & { actionLink?: { label: string; href: string } | null }) | null;
    return {
      id: r.id,
      sender: r.role === "user" ? ("user" as const) : ("jarvis" as const),
      text: r.content,
      timestamp: r.createdAt.toISOString(),
      attachments: r.attachmentsJson ?? [],
      executedActions: r.actionsJson ?? [],
      actionLink: tel?.actionLink ?? undefined,
      telemetry: tel
        ? {
            provider: String(tel.provider ?? ""),
            model: String(tel.model ?? ""),
            runtimeMs: Number(tel.runtimeMs ?? 0),
            inputTokens: Number(tel.inputTokens ?? 0),
            outputTokens: Number(tel.outputTokens ?? 0),
            costUsd: Number(tel.costUsd ?? 0),
          }
        : undefined,
    };
  });
}
