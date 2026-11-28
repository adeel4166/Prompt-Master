import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { discordConnections, sandboxRuns, workspaces } from "@/lib/server/schema";
import { logPlatformAudit } from "@/lib/server/super-admin";

const patchWorkspaceAdminSchema = z.object({
  plan: z.enum(["Free", "Pro", "Team"]).optional(),
  status: z.enum(["active", "suspended", "paused"]).optional(),
  storageQuotaGb: z.number().min(1).max(10_000).optional(),
  maxAgents: z.number().int().min(1).max(1000).optional(),
  monthlySandboxCap: z.number().int().min(10).max(100_000).optional(),
  builtInVoiceOverride: z.enum(["inherit", "enabled", "disabled"]).optional(),
  resetVoiceCounter: z.boolean().optional(),
  forceSandboxCleanup: z.boolean().optional(),
  reason: z.string().max(300).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireSuperAdmin();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchWorkspaceAdminSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid admin workspace patch" }, { status: 400 });

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    const patch: Record<string, unknown> = {};
    if (parsed.data.plan) patch.plan = parsed.data.plan;
    if (parsed.data.status) {
      patch.status = parsed.data.status;
      patch.companyPaused = parsed.data.status !== "active";
    }
    if (typeof parsed.data.storageQuotaGb === "number") patch.storageQuotaGb = parsed.data.storageQuotaGb;
    if (typeof parsed.data.maxAgents === "number") patch.maxAgents = parsed.data.maxAgents;
    if (typeof parsed.data.monthlySandboxCap === "number") patch.monthlySandboxCap = parsed.data.monthlySandboxCap;
    if (parsed.data.builtInVoiceOverride) patch.builtInVoiceOverride = parsed.data.builtInVoiceOverride;
    if (parsed.data.resetVoiceCounter) patch.builtInVoiceCharsUsed = 0;

    if (Object.keys(patch).length > 0) {
      await db.update(workspaces).set(patch).where(eq(workspaces.id, id));
    }

    if (parsed.data.status === "suspended") {
      await db.update(discordConnections).set({ connected: false }).where(eq(discordConnections.workspaceId, id));
    }

    if (parsed.data.forceSandboxCleanup) {
      await db
        .update(sandboxRuns)
        .set({ status: "failed", exitSummary: "Force-cleaned by Platform Super Admin", destroyedAt: new Date() })
        .where(eq(sandboxRuns.workspaceId, id));
    }

    await logPlatformAudit(admin, "ADMIN_WORKSPACE_UPDATED", "workspace", id, parsed.data);
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireSuperAdmin();
    const { id } = await context.params;
    if (id === admin.workspaceId) {
      return NextResponse.json({ error: "Cannot delete your own active Super Admin workspace." }, { status: 400 });
    }
    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    await db.delete(workspaces).where(eq(workspaces.id, id));
    await logPlatformAudit(admin, "ADMIN_WORKSPACE_DELETED", "workspace", id);
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
