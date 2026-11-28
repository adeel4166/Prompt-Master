import { execFile } from "child_process";
import { promisify } from "util";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { sandboxRuns } from "@/lib/server/schema";
import { listAdminInfrastructure, logPlatformAudit } from "@/lib/server/super-admin";

const execFileAsync = promisify(execFile);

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

    const [run] = await db.select().from(sandboxRuns).where(eq(sandboxRuns.id, parsed.data.runId)).limit(1);
    if (!run) return NextResponse.json({ error: "Sandbox run not found" }, { status: 404 });

    // Actually stop the container when this run used Docker; never just relabel the DB row.
    let containerRemoved: boolean | null = null;
    let containerError: string | null = null;
    if (run.mode === "docker" && run.containerId && !run.containerId.startsWith("local-") && !run.destroyedAt) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(run.containerId)) {
        return NextResponse.json({ error: "Stored container id is not a valid Docker identifier." }, { status: 400 });
      }
      try {
        await execFileAsync("docker", ["rm", "-f", run.containerId], { timeout: 20_000 });
        containerRemoved = true;
      } catch (err) {
        const msg = (err as Error & { stderr?: string }).stderr || (err as Error).message;
        if (/No such container/i.test(msg)) {
          containerRemoved = true; // already gone
        } else {
          containerRemoved = false;
          containerError = msg.slice(0, 300);
        }
      }
      if (!containerRemoved) {
        await logPlatformAudit(admin, "ADMIN_SANDBOX_KILL_FAILED", "sandbox_run", run.id, { containerError });
        return NextResponse.json({ error: `Failed to remove container: ${containerError}` }, { status: 502 });
      }
    }

    await db
      .update(sandboxRuns)
      .set({
        status: "failed",
        exitSummary: "Terminated by Platform Super Admin",
        destroyedAt: run.destroyedAt ?? new Date(),
      })
      .where(eq(sandboxRuns.id, run.id));

    await logPlatformAudit(admin, "ADMIN_SANDBOX_KILLED", "sandbox_run", run.id, { mode: run.mode, containerRemoved });
    return NextResponse.json({ ok: true, runId: run.id, containerRemoved });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
