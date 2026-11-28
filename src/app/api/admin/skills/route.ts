import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { workspaces, workspaceSkills } from "@/lib/server/schema";
import { logPlatformAudit } from "@/lib/server/super-admin";

const moderateSkillSchema = z.object({
  id: z.string().min(1),
  securityStatus: z.enum(["verified", "review_required", "blocked"]).optional(),
  remove: z.boolean().optional(),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const db = getMysqlDb();
    if (!db) return NextResponse.json({ skills: [] });

    const [skillRows, wsRows] = await Promise.all([
      db
        .select({
          id: workspaceSkills.id,
          workspaceId: workspaceSkills.workspaceId,
          slug: workspaceSkills.slug,
          name: workspaceSkills.name,
          category: workspaceSkills.category,
          sourceType: workspaceSkills.sourceType,
          sourceRef: workspaceSkills.sourceRef,
          securityStatus: workspaceSkills.securityStatus,
          version: workspaceSkills.version,
          createdAt: workspaceSkills.createdAt,
        })
        .from(workspaceSkills)
        .orderBy(desc(workspaceSkills.createdAt))
        .limit(100),
      db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces),
    ]);

    const wsMap = new Map(wsRows.map((w) => [w.id, w.name]));
    return NextResponse.json({
      skills: skillRows.map((s) => ({
        ...s,
        workspaceName: wsMap.get(s.workspaceId) ?? s.workspaceId,
        createdAt: s.createdAt.toISOString(),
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
    const parsed = moderateSkillSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid moderation action" }, { status: 400 });

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    if (parsed.data.remove) {
      await db.delete(workspaceSkills).where(eq(workspaceSkills.id, parsed.data.id));
      await logPlatformAudit(admin, "ADMIN_SKILL_DELETED", "workspace_skill", parsed.data.id);
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.securityStatus) {
      await db
        .update(workspaceSkills)
        .set({ securityStatus: parsed.data.securityStatus })
        .where(eq(workspaceSkills.id, parsed.data.id));
      await logPlatformAudit(admin, "ADMIN_SKILL_MODERATED", "workspace_skill", parsed.data.id, {
        securityStatus: parsed.data.securityStatus,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
