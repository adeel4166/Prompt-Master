import { NextResponse } from "next/server";
import { requireSession, revokeCurrentSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

export async function POST() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession({ allowPending2fa: true, allowUnverifiedEmail: true });
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "AUTH_LOGOUT",
    target: session.email,
  });
  await revokeCurrentSession();
  return NextResponse.json({ ok: true });
}
