import { NextResponse } from "next/server";
import { requireSession, revokeCurrentSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

export async function POST() {
  const session = await requireSession();
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "AUTH_LOGOUT",
    target: session.email,
  });
  await revokeCurrentSession();
  return NextResponse.json({ ok: true });
}
