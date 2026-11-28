import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import {
  CONNECTOR_CATALOG,
  discoverRemoteMcpTools,
  getCatalogEntry,
  maskConnectorConfig,
  testConnectorConnection,
} from "@/lib/server/connectors";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import type { ScopeDecision } from "@/lib/server/schema";
import { errorResponse } from "@/lib/server/http-errors";

const createConnectorSchema = z.object({
  slug: z.enum([
    "github",
    "discord",
    "linear",
    "jira",
    "figma",
    "slack",
    "sentry",
    "vercel",
    "mysql_readonly",
    "postgres_readonly",
    "custom_mcp",
  ]),
  name: z.string().min(1).max(120).optional(),
  configSecret: z.string().optional(),
  serverUrl: z.string().optional(),
  authHeader: z.string().optional(),
  scopeMatrix: z.record(z.string(), z.enum(["allow", "hold", "deny"])).optional(),
  assignAgentIds: z.array(z.string()).optional(),
});

export async function GET() {
  try {
    const session = await requireSession();
    const tenant = withWorkspaceScope(session.workspaceId);
    const [connectors, permissions, agents] = await Promise.all([
      tenant.mcpConnectors.list(),
      tenant.agentConnectorPermissions.list(),
      tenant.agents.list(),
    ]);

    return NextResponse.json({
      connectors: connectors.map((c) => {
        const assignedPerms = permissions.filter((p) => p.connectorId === c.id && p.enabled);
        return {
          id: c.id,
          slug: c.slug,
          name: c.name,
          category: c.category,
          authType: c.authType,
          status: c.status,
          maskedPreview: c.maskedPreview,
          scopeMatrix: c.scopeMatrixJson,
          discoveredTools: c.discoveredToolsJson,
          lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
          createdAt: c.createdAt.toISOString(),
          assignedAgentIds: assignedPerms.map((p) => p.agentId),
          agentPermissions: permissions
            .filter((p) => p.connectorId === c.id)
            .map((p) => ({
              agentId: p.agentId,
              enabled: p.enabled,
              allowedScopes: p.allowedScopesJson,
            })),
        };
      }),
      catalog: CONNECTOR_CATALOG,
      agents: agents.map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        status: a.status,
      })),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 401 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createConnectorSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid connector payload", details: parsed.error.flatten() }, { status: 400 });
    }

    const { slug, name, configSecret, serverUrl, authHeader, scopeMatrix, assignAgentIds } = parsed.data;
    const catalogEntry = getCatalogEntry(slug);
    const tenant = withWorkspaceScope(session.workspaceId);

    let rawConfig = configSecret?.trim() || "";
    let discoveredTools = catalogEntry?.defaultTools ?? [];
    let defaultMatrix: Record<string, ScopeDecision> = { ...(catalogEntry?.defaultScopeMatrix ?? {}) };
    let discoveryNote = "";

    const existing = slug !== "custom_mcp" ? await tenant.mcpConnectors.getBySlug(slug) : null;

    if (slug === "custom_mcp") {
      if (!serverUrl?.trim() || !/^https?:\/\//i.test(serverUrl.trim())) {
        return NextResponse.json({ error: "Custom MCP serverUrl must start with https:// or http://" }, { status: 400 });
      }
      rawConfig = JSON.stringify({
        serverUrl: serverUrl.trim(),
        authHeader: authHeader?.trim() || undefined,
      });
      const slugPrefix = (name || "custom").toLowerCase().replace(/[^a-z0-9]+/g, "_");
      try {
        const discovery = await discoverRemoteMcpTools(serverUrl.trim(), authHeader, slugPrefix);
        discoveredTools = discovery.tools;
        discoveryNote = discovery.note;
      } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 400 });
      }
      defaultMatrix = {};
      for (const tool of discoveredTools) {
        defaultMatrix[tool.name] = tool.riskLevel === "low" ? "allow" : "hold";
      }
    } else {
      // Every connector must be verified live against its provider before it is marked connected.
      let configToTest = rawConfig;
      if (!configToTest && existing?.encryptedConfig) {
        try {
          configToTest = decryptSecret(existing.encryptedConfig, session.workspaceId);
        } catch {
          return NextResponse.json(
            { error: "Stored connector credential could not be decrypted. Paste the credential again." },
            { status: 400 }
          );
        }
      }
      if (!configToTest) {
        return NextResponse.json(
          { error: `${catalogEntry?.credentialLabel ?? "A credential"} is required to connect ${catalogEntry?.name ?? slug}.` },
          { status: 400 }
        );
      }
      const testRes = await testConnectorConnection(slug, configToTest);
      if (!testRes.ok) {
        return NextResponse.json({ error: testRes.detail }, { status: 400 });
      }
      discoveryNote = testRes.detail;
    }

    const finalMatrix: Record<string, ScopeDecision> = {
      ...defaultMatrix,
      ...(scopeMatrix ?? {}),
    };

    const connectorId = existing?.id ?? `conn-${slug.slice(0, 10)}-${crypto.randomBytes(3).toString("hex")}`;

    const saved = await tenant.mcpConnectors.upsert({
      id: connectorId,
      slug,
      name: name?.trim() || catalogEntry?.name || "Custom MCP Server",
      category: slug === "custom_mcp" ? "custom_mcp" : catalogEntry?.category ?? "core",
      authType: slug === "custom_mcp" ? "mcp_remote" : catalogEntry?.authType ?? "api_token",
      status: "connected",
      encryptedConfig: rawConfig ? encryptSecret(rawConfig, session.workspaceId) : existing?.encryptedConfig ?? null,
      maskedPreview: rawConfig ? maskConnectorConfig(slug, rawConfig) : existing?.maskedPreview ?? null,
      scopeMatrixJson: finalMatrix,
      discoveredToolsJson: discoveredTools,
      lastSyncAt: new Date(),
    });

    if (assignAgentIds && assignAgentIds.length > 0) {
      const defaultAllowed = Object.entries(finalMatrix)
        .filter(([, dec]) => dec !== "deny")
        .map(([tool]) => tool);
      for (const agentId of assignAgentIds) {
        await tenant.agentConnectorPermissions.upsert({
          agentId,
          connectorId: saved.id,
          enabled: true,
          allowedScopesJson: defaultAllowed,
        });
      }
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "MCP_CONNECTOR_CONNECTED",
      target: `${saved.name} (${saved.slug})`,
      metadata: { connectorId: saved.id, toolsDiscovered: discoveredTools.length, note: discoveryNote },
    });

    return NextResponse.json(
      {
        ok: true,
        note: discoveryNote,
        connector: {
          id: saved.id,
          slug: saved.slug,
          name: saved.name,
          category: saved.category,
          authType: saved.authType,
          status: saved.status,
          maskedPreview: saved.maskedPreview,
          scopeMatrix: saved.scopeMatrixJson,
          discoveredTools: saved.discoveredToolsJson,
          lastSyncAt: saved.lastSyncAt?.toISOString() ?? null,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return errorResponse(err);
  }
}
