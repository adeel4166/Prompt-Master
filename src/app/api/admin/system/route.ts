import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { platformAuditLogs, platformSettings } from "@/lib/server/schema";
import { getPlatformSettingsRow, logPlatformAudit } from "@/lib/server/super-admin";

const patchSystemSchema = z.object({
  globalKillSwitch: z.boolean().optional(),
  cliOauthEnabled: z.boolean().optional(),
  signupsEnabled: z.boolean().optional(),
  maintenanceMode: z.boolean().optional(),
  announcementBanner: z.string().max(500).nullable().optional(),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const db = getMysqlDb();
    const settings = await getPlatformSettingsRow();
    const auditLogs = db
      ? await db.select().from(platformAuditLogs).orderBy(desc(platformAuditLogs.createdAt)).limit(50)
      : [];
    return NextResponse.json({
      settings,
      auditLogs: auditLogs.map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json();
    const parsed = patchSystemSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid system settings" }, { status: 400 });

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    await db.update(platformSettings).set(parsed.data).where(eq(platformSettings.id, "global"));
    await logPlatformAudit(admin, "ADMIN_SYSTEM_SETTINGS_UPDATED", "platform_settings", "global", parsed.data);
    const updated = await getPlatformSettingsRow();
    return NextResponse.json({ ok: true, settings: updated });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
