import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/server/auth";
import { listAdminUsers } from "@/lib/server/super-admin";

export async function GET() {
  try {
    await requireSuperAdmin();
    const users = await listAdminUsers();
    return NextResponse.json({ users });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
