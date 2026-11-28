import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const assignSkillSchema = z.object({
  skillId: z.string().min(1),
  enabled: z.boolean().default(true),
  remove: z.boolean().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id: agentId } = await context.params;
    const body = await request.json();
    const parsed = assignSkillSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid skill assignment" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const [agent, skill] = await Promise.all([
      tenant.agents.getById(agentId),
      tenant.workspaceSkills.getById(parsed.data.skillId),
    ]);
    if (!agent) return NextResponse.json({ error: "Agent not found in workspace" }, { status: 404 });
    if (!skill) return NextResponse.json({ error: "Skill not found in workspace" }, { status: 404 });

    if (parsed.data.enabled && !parsed.data.remove && skill.securityStatus !== "verified") {
      return NextResponse.json(
        { error: `Skill "${skill.name}" has status "${skill.securityStatus}" and must be approved/verified before assignment.` },
        { status: 403 }
      );
    }

    if (parsed.data.remove) {
      await tenant.agentSkills.removeAssignment(agentId, skill.id);
    } else {
      await tenant.agentSkills.setAssignment(agentId, skill.id, parsed.data.enabled);
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: parsed.data.remove
        ? "AGENT_SKILL_UNASSIGNED"
        : parsed.data.enabled
        ? "AGENT_SKILL_ENABLED"
        : "AGENT_SKILL_DISABLED",
      target: `${agent.name} <-> ${skill.slug}`,
      metadata: { agentId, skillId: skill.id, enabled: parsed.data.enabled },
    });

    return NextResponse.json({ ok: true, agentId, skillId: skill.id, enabled: parsed.data.enabled });
  } catch (err) {
    return errorResponse(err);
  }
}
