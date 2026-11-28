import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const assignSchema = z.object({
  connectorId: z.string().min(1),
  enabled: z.boolean(),
  allowedScopes: z.array(z.string()),
});

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id: agentId } = await context.params;
    const tenant = withWorkspaceScope(session.workspaceId);

    const [agent, connectors, perms] = await Promise.all([
      tenant.agents.getById(agentId),
      tenant.mcpConnectors.list(),
      tenant.agentConnectorPermissions.list({ agentId }),
    ]);

    if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });

    const permMap = new Map(perms.map((p) => [p.connectorId, p]));

    return NextResponse.json({
      agentId,
      connectors: connectors.map((c) => {
        const perm = permMap.get(c.id);
        return {
          id: c.id,
          slug: c.slug,
          name: c.name,
          category: c.category,
          status: c.status,
          maskedPreview: c.maskedPreview,
          scopeMatrix: c.scopeMatrixJson,
          discoveredTools: c.discoveredToolsJson,
          enabled: perm?.enabled ?? false,
          allowedScopes: perm?.allowedScopesJson ?? [],
        };
      }),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id: agentId } = await context.params;
    const body = await request.json();
    const parsed = assignSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid agent connector permission payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const [agent, connector] = await Promise.all([
      tenant.agents.getById(agentId),
      tenant.mcpConnectors.getById(parsed.data.connectorId),
    ]);
    if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    if (!connector) return NextResponse.json({ error: "Connector not found" }, { status: 404 });

    const saved = await tenant.agentConnectorPermissions.upsert({
      agentId,
      connectorId: connector.id,
      enabled: parsed.data.enabled,
      allowedScopesJson: parsed.data.allowedScopes,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "AGENT_CONNECTOR_PERMISSIONS_UPDATED",
      target: `${agent.name} → ${connector.name}`,
      metadata: {
        agentId,
        connectorId: connector.id,
        enabled: saved.enabled,
        allowedScopes: saved.allowedScopesJson,
      },
    });

    return NextResponse.json({ ok: true, permission: saved });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
