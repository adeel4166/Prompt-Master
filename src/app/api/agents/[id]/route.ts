import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const patchAgentSchema = z.object({
  status: z.enum(["working", "idle", "stuck", "stopped"]).optional(),
  model: z.string().min(2).max(64).optional(),
  credentialSource: z.enum(["auto", "api_key", "cli_session"]).optional(),
  tokenLimit: z.number().int().min(50_000).max(50_000_000).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchAgentSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid agent patch" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const updated = await tenant.agents.update(id, {
      status: parsed.data.status,
      model: parsed.data.model,
      credentialSource: parsed.data.credentialSource,
      dailyTokenLimit: parsed.data.tokenLimit,
    });
    if (!updated) return NextResponse.json({ error: "Agent not found" }, { status: 404 });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "AGENT_UPDATED",
      target: updated.name,
      metadata: parsed.data,
    });
    return NextResponse.json({ agent: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
