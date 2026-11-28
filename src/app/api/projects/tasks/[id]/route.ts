import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const moveSchema = z.object({ column: z.enum(["backlog", "in_progress", "in_review", "done"]) });

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const { id } = await context.params;
  const body = await request.json();
  const parsed = moveSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid kanban column" }, { status: 400 });

  const tenant = withWorkspaceScope(session.workspaceId);
  const updated = await tenant.projectTasks.update(id, {
    kanbanStage: parsed.data.column,
  });

  await tenant.auditLogs.insert({
    actor: session.name,
    action: "KANBAN_TASK_MOVED",
    target: `${id} -> ${parsed.data.column}`,
  });

  return NextResponse.json({
    ok: true,
    id,
    column: parsed.data.column,
    task: updated,
  });
}
