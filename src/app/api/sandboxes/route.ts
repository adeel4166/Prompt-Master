import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const [ws, runs, activeCount] = await Promise.all([
    tenant.workspace.get(),
    tenant.sandboxRuns.list(25),
    tenant.sandboxRuns.countActive(),
  ]);

  return NextResponse.json({
    activeSandboxes: activeCount,
    // The sandbox runner enforces no concurrent-sandbox cap, so none is reported.
    maxSandboxes: null,
    storageUsedGb: ws?.storageUsedGb ?? null,
    storageQuotaGb: ws?.storageQuotaGb ?? null,
    runs: runs.map((r) => ({
      id: r.id,
      taskId: r.taskId,
      projectId: r.projectId,
      agentId: r.agentId,
      containerId: r.containerId,
      mode: r.mode,
      status: r.status,
      branchName: r.branchName,
      diskUsedMb: r.diskUsedMb,
      exitSummary: r.exitSummary,
      startedAt: r.startedAt.toISOString(),
      destroyedAt: r.destroyedAt?.toISOString() ?? null,
    })),
  });
}
