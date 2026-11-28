import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import {
  CURATED_STARTER_SKILLS,
  SkillImportError,
  importSkillFromSource,
  parseSkillMarkdown,
  scanSkillSecurity,
  slugifySkillName,
} from "@/lib/server/skills";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const createSkillSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("import"),
    sourceRef: z.string().min(3).max(512),
    category: z.enum(["engineering", "qa", "security", "devops", "design", "custom"]).optional(),
  }),
  z.object({
    mode: z.literal("marketplace"),
    slug: z.string().min(1).max(120),
  }),
  z.object({
    mode: z.literal("custom"),
    name: z.string().min(2).max(160),
    description: z.string().min(3).max(500).optional(),
    category: z.enum(["engineering", "qa", "security", "devops", "design", "custom"]).default("custom"),
    skillMarkdown: z.string().min(10).max(100_000),
    requiredTools: z.array(z.string()).optional(),
  }),
]);

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const [skills, assignments] = await Promise.all([
    tenant.workspaceSkills.list(),
    tenant.agentSkills.listAll(),
  ]);

  return NextResponse.json({
    skills: skills.map((sk) => ({
      id: sk.id,
      slug: sk.slug,
      name: sk.name,
      description: sk.description,
      category: sk.category,
      sourceType: sk.sourceType,
      sourceRef: sk.sourceRef,
      skillMarkdown: sk.skillMarkdown,
      requiredTools: sk.requiredToolsJson,
      securityStatus: sk.securityStatus,
      version: sk.version,
      assignedAgentIds: assignments
        .filter((a) => a.skillId === sk.id && a.enabled)
        .map((a) => a.agentId),
      createdAt: sk.createdAt.toISOString(),
    })),
    marketplace: CURATED_STARTER_SKILLS,
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createSkillSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid skill payload", details: parsed.error.flatten() }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);

    if (parsed.data.mode === "import") {
      const res = await importSkillFromSource(
        session.workspaceId,
        { sourceRef: parsed.data.sourceRef, category: parsed.data.category },
        session.name
      );
      return NextResponse.json({ ok: true, ...res }, { status: 201 });
    }

    if (parsed.data.mode === "marketplace") {
      const targetSlug = parsed.data.slug;
      const template = CURATED_STARTER_SKILLS.find((c) => c.slug === targetSlug);
      if (!template) return NextResponse.json({ error: "Marketplace skill not found" }, { status: 404 });

      const skill = await tenant.workspaceSkills.upsert({
        slug: template.slug,
        name: template.name,
        description: template.description,
        category: template.category,
        sourceType: "marketplace",
        sourceRef: `curated://${template.slug}`,
        skillMarkdown: template.skillMarkdown,
        requiredToolsJson: template.requiredTools,
        securityStatus: "verified",
        version: template.version,
      });

      await tenant.auditLogs.insert({
        actor: session.name,
        action: "SKILL_INSTALLED_MARKETPLACE",
        target: skill.slug,
      });
      return NextResponse.json({ ok: true, skill }, { status: 201 });
    }

    // Custom SKILL.md
    const fm = parseSkillMarkdown(parsed.data.skillMarkdown, parsed.data.name);
    const scan = scanSkillSecurity(parsed.data.skillMarkdown);
    const skill = await tenant.workspaceSkills.upsert({
      slug: slugifySkillName(parsed.data.name),
      name: parsed.data.name.trim(),
      description: parsed.data.description?.trim() || fm.description,
      category: parsed.data.category,
      sourceType: "custom",
      sourceRef: "custom://editor",
      skillMarkdown: parsed.data.skillMarkdown,
      requiredToolsJson: parsed.data.requiredTools ?? fm.requiredTools ?? [],
      securityStatus: scan.status,
      version: fm.version || "1.0.0",
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "SKILL_CREATED_CUSTOM",
      target: `${skill.slug} (${scan.status})`,
      metadata: { findings: scan.findings },
    });

    return NextResponse.json({ ok: true, skill, scan }, { status: 201 });
  } catch (err) {
    const status = err instanceof SkillImportError ? 422 : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
