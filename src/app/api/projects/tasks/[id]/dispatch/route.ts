import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { enqueueTaskExecution } from "@/lib/server/queue";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

/**
 * Dispatches a project task to the BullMQ Redis worker (`pm-task-execution`)
 * to execute the 3-agent pipeline (Developer -> QA -> Reviewer) inside an ephemeral sandbox.
 */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const tenant = withWorkspaceScope(session.workspaceId);

    const task = await tenant.projectTasks.getById(id);
    if (!task) {
      return NextResponse.json({ error: "Project task not found" }, { status: 404 });
    }

    const ws = await tenant.workspace.get();
    if (ws?.companyPaused) {
      return NextResponse.json(
        { error: "Workspace Emergency Off is active. Resume operations before dispatching tasks." },
        { status: 409 }
      );
    }

    // Mark in_progress BEFORE enqueueing so a fast pipeline failure (which resets the task to backlog)
    // is not overwritten by this route.
    await tenant.projectTasks.update(task.id, {
      kanbanStage: "in_progress",
      branchName: `agent/${task.id}`,
    });

    let queued;
    try {
      queued = await enqueueTaskExecution({
        workspaceId: session.workspaceId,
        projectId: task.projectId,
        taskId: task.id,
        triggeredBy: session.name,
      });
    } catch (enqueueErr) {
      await tenant.projectTasks.update(task.id, { kanbanStage: task.kanbanStage }).catch(() => {});
      throw enqueueErr;
    }

    return NextResponse.json({
      ok: true,
      taskId: task.id,
      branchName: `agent/${task.id}`,
      jobId: queued.jobId,
      transport: queued.transport,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
