import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { enqueueTaskExecution } from "@/lib/server/queue";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const answerSchema = z.object({ answer: z.string().min(1).max(2000) });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = answerSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Answer required" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const answered = await tenant.humanQuestions.answer(id, parsed.data.answer.trim(), session.name);
    if (!answered) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    // Unblock agent if stuck
    const agent = await tenant.agents.getById(answered.agentId);
    if (agent && agent.status === "stuck") {
      await tenant.agents.update(agent.id, { status: "working" });
    }

    // Re-enqueue linked blocked task onto BullMQ if present
    let reEnqueuedJobId: string | null = null;
    if (answered.taskId) {
      const task = await tenant.projectTasks.getById(answered.taskId);
      if (task && task.kanbanStage !== "done") {
        const queued = await enqueueTaskExecution({
          workspaceId: session.workspaceId,
          projectId: task.projectId,
          taskId: task.id,
          triggeredBy: `${session.name} (Answered ${id})`,
        });
        reEnqueuedJobId = queued.jobId;
      }
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "HUMAN_QUESTION_ANSWERED",
      target: id,
      metadata: {
        answerPreview: parsed.data.answer.slice(0, 120),
        taskId: answered.taskId,
        reEnqueuedJobId,
      },
    });

    return NextResponse.json({ ok: true, id, reEnqueuedJobId });
  } catch (err) {
    return errorResponse(err);
  }
}
