import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { scanSkillSecurity } from "@/lib/server/skills";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const patchSkillSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  description: z.string().min(2).max(500).optional(),
  category: z.enum(["engineering", "qa", "security", "devops", "design", "custom"]).optional(),
  skillMarkdown: z.string().min(10).max(100_000).optional(),
  securityStatus: z.enum(["verified", "review_required", "blocked"]).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchSkillSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid skill patch" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.workspaceSkills.getById(id);
    if (!existing) return NextResponse.json({ error: "Skill not found" }, { status: 404 });

    let nextSecurity = parsed.data.securityStatus ?? existing.securityStatus;
    if (parsed.data.skillMarkdown && !parsed.data.securityStatus) {
      nextSecurity = scanSkillSecurity(parsed.data.skillMarkdown).status;
    }

    const updated = await tenant.workspaceSkills.update(id, {
      ...parsed.data,
      securityStatus: nextSecurity,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "SKILL_UPDATED",
      target: `${existing.slug} (${id})`,
      metadata: { securityStatus: nextSecurity },
    });

    return NextResponse.json({ ok: true, skill: updated });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const { id } = await context.params;
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.workspaceSkills.remove(id);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "SKILL_DELETED",
    target: id,
  });
  return NextResponse.json({ ok: true, id });
}
