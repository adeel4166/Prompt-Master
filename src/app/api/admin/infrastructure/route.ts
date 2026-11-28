import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { sandboxRuns } from "@/lib/server/schema";
import { listAdminInfrastructure, logPlatformAudit } from "@/lib/server/super-admin";

const killSandboxSchema = z.object({
  runId: z.string().min(1),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const data = await listAdminInfrastructure();
    return NextResponse.json(data);
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json();
    const parsed = killSandboxSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "runId required" }, { status: 400 });

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    await db
      .update(sandboxRuns)
      .set({
        status: "failed",
        exitSummary: "Terminated by Platform Super Admin",
        destroyedAt: new Date(),
      })
      .where(eq(sandboxRuns.id, parsed.data.runId));

    await logPlatformAudit(admin, "ADMIN_SANDBOX_KILLED", "sandbox_run", parsed.data.runId);
    return NextResponse.json({ ok: true, runId: parsed.data.runId });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
