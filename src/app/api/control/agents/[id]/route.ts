import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const agentControlSchema = z.object({
  status: z.enum(["working", "idle", "stuck", "stopped"]).optional(),
  model: z.string().min(2).max(64).optional(),
  credentialSource: z.enum(["auto", "api_key", "cli_session"]).optional(),
  dailyTokenLimit: z.number().int().min(50_000).max(50_000_000).optional(),
  rollbackVersion: z.string().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = agentControlSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid agent control payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const { rollbackVersion, ...patch } = parsed.data;

    let updated = await tenant.agents.update(id, patch);
    if (!updated) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }

    if (rollbackVersion) {
      const versions = await tenant.agentVersions.listByAgent(id);
      const match = versions.find((v) => v.version === rollbackVersion);
      if (match) {
        updated =
          (await tenant.agents.update(id, {
            model: match.snapshotJson.model,
            promptConfig5Layer: match.snapshotJson.promptConfig5Layer,
            score: match.score,
          })) ?? updated;
      }
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: parsed.data.status ? `AGENT_STATUS_${parsed.data.status.toUpperCase()}` : "AGENT_UPDATED",
      target: updated.name,
      metadata: parsed.data,
    });

    return NextResponse.json({ ok: true, agent: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
