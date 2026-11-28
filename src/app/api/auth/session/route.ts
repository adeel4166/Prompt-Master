import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

export async function GET() {
  const session = await requireSession();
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
