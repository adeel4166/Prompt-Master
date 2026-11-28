import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

export async function GET() {
  const session = await requireSession();
  const tenant = withWorkspaceScope(session.workspaceId);
  const [ws, runs, activeCount] = await Promise.all([
    tenant.workspace.get(),
    tenant.sandboxRuns.list(25),
    tenant.sandboxRuns.countActive(),
  ]);

  return NextResponse.json({
    activeSandboxes: activeCount,
    maxSandboxes: ws?.plan === "Team" ? 12 : ws?.plan === "Pro" ? 6 : 2,
    storageUsedGb: ws?.storageUsedGb ?? 0,
    storageQuotaGb: ws?.storageQuotaGb ?? 100,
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
