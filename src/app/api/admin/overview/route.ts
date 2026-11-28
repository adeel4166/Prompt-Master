import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getAdminOverviewData } from "@/lib/server/super-admin";

export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await getAdminOverviewData();
    return NextResponse.json(data);
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
