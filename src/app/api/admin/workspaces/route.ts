import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/server/auth";
import { listAdminWorkspaces } from "@/lib/server/super-admin";

export async function GET() {
  try {
    await requireSuperAdmin();
    const workspaces = await listAdminWorkspaces();
    return NextResponse.json({ workspaces });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
