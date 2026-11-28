import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import {
  cancelMeeting,
  createMeeting,
  issueDirective,
  listAgentMessages,
  listDirectives,
  listMeetings,
  messageAgent,
  revokeDirective,
  runMeeting,
} from "@/lib/server/jarvis-ceo";
import { errorResponse } from "@/lib/server/http-errors";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

export const maxDuration = 600;

/** GET /api/jarvis/ceo - meetings, directives and the agent comms feed for the Jarvis command center. */
export async function GET() {
  try {
    const session = await requireSession();
    const [meetings, directives, messages] = await Promise.all([
      listMeetings(session.workspaceId, 30),
      listDirectives(session.workspaceId, true),
      listAgentMessages(session.workspaceId, 80),
    ]);
    return NextResponse.json({ meetings, directives, messages });
  } catch (err) {
    return errorResponse(err);
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_meeting"),
    title: z.string().min(2).max(200),
    agenda: z.string().min(2).max(4000),
    agentIds: z.array(z.string().min(1).max(64)).max(8).optional(),
    departmentId: z.string().min(1).max(64).optional(),
    scheduledFor: z.string().datetime({ offset: true }).optional(),
    createTasks: z.boolean().optional(),
  }),
  z.object({ action: z.literal("run_meeting"), meetingId: z.string().uuid(), createTasks: z.boolean().optional() }),
  z.object({ action: z.literal("cancel_meeting"), meetingId: z.string().uuid() }),
  z.object({
    action: z.literal("issue_directive"),
    scope: z.enum(["company", "department", "agent"]),
    targetId: z.string().min(1).max(64).optional(),
    text: z.string().min(3).max(1000),
  }),
  z.object({ action: z.literal("revoke_directive"), directiveId: z.string().uuid() }),
  z.object({ action: z.literal("message_agent"), agentId: z.string().min(1).max(64), message: z.string().min(1).max(4000), threadId: z.string().uuid().optional() }),
]);

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    if (session.role === "Viewer") return NextResponse.json({ error: "Viewers cannot manage the company." }, { status: 403 });
    const parsed = actionSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request", details: parsed.error.flatten() }, { status: 400 });
    const b = parsed.data;
    const ws = session.workspaceId;
    try {
      switch (b.action) {
        case "create_meeting": {
          const m = await createMeeting(ws, {
            title: b.title,
            agenda: b.agenda,
            agentIds: b.agentIds,
            departmentId: b.departmentId ?? null,
            scheduledFor: b.scheduledFor ? new Date(b.scheduledFor) : null,
            createdBy: session.name,
            createdByUserId: session.userId,
          });
          if (m.scheduledFor) return NextResponse.json({ ok: true, meetingId: m.id, scheduledFor: m.scheduledFor });
          const r = await runMeeting(ws, m.id, { actor: session.name, createTasks: b.createTasks });
          return NextResponse.json({ ok: true, meetingId: m.id, result: r });
        }
        case "run_meeting": {
          const r = await runMeeting(ws, b.meetingId, { actor: session.name, createTasks: b.createTasks });
          return NextResponse.json({ ok: true, result: r });
        }
        case "cancel_meeting":
          await cancelMeeting(ws, b.meetingId, session.name);
          return NextResponse.json({ ok: true });
        case "issue_directive": {
          const d = await issueDirective(ws, { scope: b.scope, targetId: b.targetId ?? null, text: b.text, createdBy: session.name });
          return NextResponse.json({ ok: true, directive: d });
        }
        case "revoke_directive":
          await revokeDirective(ws, b.directiveId, session.name);
          return NextResponse.json({ ok: true });
        case "message_agent": {
          const r = await messageAgent(ws, {
            toAgentId: b.agentId,
            message: b.message,
            threadId: b.threadId,
            from: { kind: "user", id: session.userId, name: session.name },
            actor: session.name,
          });
          return NextResponse.json({ ...r, ok: true, replyOk: r.ok });
        }
      }
    } catch (err) {
      const e = err as Error;
      if (e.message === "UNAUTHORIZED") throw err;
      await withWorkspaceScope(ws).auditLogs.insert({ actor: session.name, action: "JARVIS_CEO_ACTION_FAILED", target: b.action, metadata: { error: e.message.slice(0, 300) } }).catch(() => {});
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
  } catch (err) {
    return errorResponse(err);
  }
}
