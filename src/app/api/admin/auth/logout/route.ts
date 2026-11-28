import { NextResponse } from "next/server";
import { revokeAdminSession } from "@/lib/server/auth";

export async function POST() {
  await revokeAdminSession();
  return NextResponse.json({ ok: true });
}
