import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { users } from "@/lib/server/schema";
import { forceLogoutUser, logPlatformAudit } from "@/lib/server/super-admin";

const patchUserSchema = z.object({
  status: z.enum(["active", "banned"]).optional(),
  reset2fa: z.boolean().optional(),
  isSuperAdmin: z.boolean().optional(),
  forceLogout: z.boolean().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireSuperAdmin();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchUserSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid user action" }, { status: 400 });

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    const patch: Record<string, unknown> = {};
    if (parsed.data.status) patch.status = parsed.data.status;
    if (parsed.data.reset2fa) {
      patch.totpEnabled = false;
      patch.totpSecretEncrypted = null;
    }
    if (typeof parsed.data.isSuperAdmin === "boolean") {
      patch.isSuperAdmin = parsed.data.isSuperAdmin;
    }

    if (Object.keys(patch).length > 0) {
      await db.update(users).set(patch).where(eq(users.id, id));
    }
    if (parsed.data.forceLogout || parsed.data.status === "banned") {
      await forceLogoutUser(id);
    }

    await logPlatformAudit(admin, "ADMIN_USER_UPDATED", "user", id, parsed.data);
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
