import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

export async function PATCH(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const tenant = withWorkspaceScope(session.workspaceId);
    const ok = await tenant.alerts.resolve(id);
    if (!ok) return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    await tenant.auditLogs.insert({ actor: session.name, action: "ALERT_RESOLVED", target: id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
