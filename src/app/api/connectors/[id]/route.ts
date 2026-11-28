import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { maskConnectorConfig, testConnectorConnection } from "@/lib/server/connectors";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  status: z.enum(["connected", "disconnected", "error"]).optional(),
  configSecret: z.string().optional(),
  scopeMatrix: z.record(z.string(), z.enum(["allow", "hold", "deny"])).optional(),
  agentAssignments: z
    .array(
      z.object({
        agentId: z.string(),
        enabled: z.boolean(),
        allowedScopes: z.array(z.string()),
      })
    )
    .optional(),
  retest: z.boolean().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid connector patch" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.mcpConnectors.getById(id);
    if (!existing) {
      return NextResponse.json({ error: "Connector not found" }, { status: 404 });
    }

    let nextStatus = parsed.data.status ?? existing.status;
    let nextEncrypted = existing.encryptedConfig;
    let nextMasked = existing.maskedPreview;

    if (parsed.data.configSecret?.trim()) {
      const raw = parsed.data.configSecret.trim();
      const testRes = await testConnectorConnection(existing.slug, raw);
      if (!testRes.ok) {
        return NextResponse.json({ error: testRes.detail }, { status: 400 });
      }
      nextEncrypted = encryptSecret(raw, session.workspaceId);
      nextMasked = maskConnectorConfig(existing.slug, raw);
      nextStatus = "connected";
    } else if (parsed.data.retest || parsed.data.status === "connected") {
      // Never flip a connector to "connected" without a live verification of the stored credential.
      if (!existing.encryptedConfig) {
        return NextResponse.json({ error: "No stored credential to verify. Provide configSecret." }, { status: 400 });
      }
      let raw: string;
      try {
        raw = decryptSecret(existing.encryptedConfig, session.workspaceId);
      } catch {
        return NextResponse.json({ error: "Stored connector credential could not be decrypted. Re-enter it." }, { status: 400 });
      }
      const testRes = await testConnectorConnection(existing.slug, raw);
      if (!testRes.ok && parsed.data.status === "connected") {
        return NextResponse.json({ error: testRes.detail }, { status: 400 });
      }
      nextStatus = testRes.ok ? "connected" : "error";
    }

    const nextScopeMatrix = parsed.data.scopeMatrix
      ? { ...existing.scopeMatrixJson, ...parsed.data.scopeMatrix }
      : existing.scopeMatrixJson;

    const updated = await tenant.mcpConnectors.upsert({
      id: existing.id,
      slug: existing.slug,
      name: parsed.data.name?.trim() || existing.name,
      category: existing.category,
      authType: existing.authType,
      status: nextStatus,
      encryptedConfig: nextEncrypted,
      maskedPreview: nextMasked,
      scopeMatrixJson: nextScopeMatrix,
      discoveredToolsJson: existing.discoveredToolsJson,
      lastSyncAt: new Date(),
    });

    if (parsed.data.agentAssignments) {
      for (const assign of parsed.data.agentAssignments) {
        await tenant.agentConnectorPermissions.upsert({
          agentId: assign.agentId,
          connectorId: existing.id,
          enabled: assign.enabled,
          allowedScopesJson: assign.allowedScopes,
        });
      }
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "MCP_CONNECTOR_UPDATED",
      target: updated.name,
      metadata: {
        connectorId: updated.id,
        rotatedSecret: Boolean(parsed.data.configSecret),
        scopeMatrixUpdated: Boolean(parsed.data.scopeMatrix),
        agentAssignmentsCount: parsed.data.agentAssignments?.length ?? 0,
      },
    });

    return NextResponse.json({
      ok: true,
      connector: {
        id: updated.id,
        slug: updated.slug,
        name: updated.name,
        category: updated.category,
        authType: updated.authType,
        status: updated.status,
        maskedPreview: updated.maskedPreview,
        scopeMatrix: updated.scopeMatrixJson,
        discoveredTools: updated.discoveredToolsJson,
        lastSyncAt: updated.lastSyncAt?.toISOString() ?? null,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.mcpConnectors.getById(id);
    if (!existing) {
      return NextResponse.json({ error: "Connector not found" }, { status: 404 });
    }

    // Wipe encrypted config & remove connector
    await tenant.mcpConnectors.delete(id);
    await tenant.auditLogs.insert({
      actor: session.name,
      action: "MCP_CONNECTOR_DISCONNECTED",
      target: `${existing.name} (${existing.slug})`,
      metadata: { connectorId: id, encryptedConfigWiped: true },
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return errorResponse(err);
  }
}
