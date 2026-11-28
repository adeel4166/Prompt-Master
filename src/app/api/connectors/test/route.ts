import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { assertReadOnlySql, testConnectorConnection } from "@/lib/server/connectors";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const testSchema = z.object({
  connectorId: z.string().optional(),
  slug: z
    .enum([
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
    ])
    .optional(),
  configSecret: z.string().optional(),
  sampleSql: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = testSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid test payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);

    // Optional read-only SQL guard test
    if (parsed.data.sampleSql) {
      const guard = assertReadOnlySql(parsed.data.sampleSql);
      if (!guard.ok) {
        return NextResponse.json({ ok: false, blockedBySqlGuard: true, detail: guard.reason }, { status: 403 });
      }
      return NextResponse.json({ ok: true, detail: "SQL passed Read-Only Guard.", sanitized: guard.sanitized });
    }

    let slug = parsed.data.slug;
    let rawConfig = parsed.data.configSecret ?? "";

    if (parsed.data.connectorId) {
      const existing = await tenant.mcpConnectors.getById(parsed.data.connectorId);
      if (!existing) return NextResponse.json({ error: "Connector not found" }, { status: 404 });
      slug = existing.slug;
      if (!rawConfig && existing.encryptedConfig) {
        try {
          rawConfig = decryptSecret(existing.encryptedConfig, session.workspaceId);
        } catch {
          return NextResponse.json(
            { ok: false, status: "error", detail: "Stored connector credential could not be decrypted. Re-enter the credential." },
            { status: 400 }
          );
        }
      }

      const result = await testConnectorConnection(slug, rawConfig);
      await tenant.mcpConnectors.upsert({
        ...existing,
        status: result.ok ? "connected" : "error",
        lastSyncAt: new Date(),
      });
      await tenant.auditLogs.insert({
        actor: session.name,
        action: "MCP_CONNECTOR_PING",
        target: existing.name,
        metadata: { ok: result.ok, latencyMs: result.latencyMs, detail: result.detail },
      });
      return NextResponse.json(result);
    }

    if (!slug) return NextResponse.json({ error: "connectorId or slug required" }, { status: 400 });
    const result = await testConnectorConnection(slug, rawConfig);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
