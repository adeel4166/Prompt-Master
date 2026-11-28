import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession({ allowPending2fa: true, allowUnverifiedEmail: true });
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const ws = await tenant.workspace.get();

  return NextResponse.json({
    authenticated: true,
    driver: tenant.driver,
    user: {
      id: session.userId,
      name: session.name,
      email: session.email,
      role: session.role,
      isSuperAdmin: session.isSuperAdmin,
      totpEnabled: session.totpEnabled,
      twoFactorVerified: session.twoFactorVerified,
    },
    workspace: ws,
  });
}
