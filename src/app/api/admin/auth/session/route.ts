import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/server/auth";

export async function GET() {
  try {
    const admin = await requireSuperAdmin();
    return NextResponse.json({
      authenticated: true,
      admin: { id: admin.userId, name: admin.name, email: admin.email },
    });
  } catch {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
}
