import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { computeCliBinaryHash, encryptCliSessionMetadata } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import type { AIProviderId } from "@/lib/types";

const providerParamSchema = z.enum(["anthropic", "openai", "google"]);

const patchSchema = z.object({
  action: z.enum(["refresh_cli", "switch_auth"]),
  authMethod: z.enum(["api_key", "cli_oauth"]).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const session = await requireSession();
    const { provider: rawProvider } = await context.params;
    const providerParsed = providerParamSchema.safeParse(rawProvider);
    if (!providerParsed.success) {
      return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    }
    const provider: AIProviderId = providerParsed.data;

    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid provider patch" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.providers.getByProvider(provider);
    if (!existing) {
      return NextResponse.json({ error: "Provider connection not found" }, { status: 404 });
    }

    if (parsed.data.action === "refresh_cli") {
      const exp = new Date(Date.now() + 90 * 86_400_000);
      const cliCmd = provider === "anthropic" ? "claude" : provider === "openai" ? "codex login --device-auth" : "gemini";
      const encryptedSecret = encryptCliSessionMetadata(
        {
          session_id: `sbx-${session.workspaceId.slice(0, 8)}-${provider}-${Date.now().toString(36).slice(-4)}`,
          account_email: existing.accountEmail ?? session.email,
          expires_at: exp.toISOString(),
          cli_binary_hash: computeCliBinaryHash(provider, cliCmd),
          provider,
          subscription_plan: existing.subscriptionPlan ?? undefined,
        },
        session.workspaceId
      );

      const updated = await tenant.providers.upsert({
        provider,
        authMethod: "cli_oauth",
        encryptedSecret,
        maskedPreview: existing.maskedPreview,
        accountEmail: existing.accountEmail,
        subscriptionPlan: existing.subscriptionPlan,
        cliSessionStatus: "connected",
        expiresAt: exp,
      });

      await tenant.auditLogs.insert({
        actor: session.name,
        action: "PROVIDER_CLI_SESSION_REFRESHED",
        target: provider,
        metadata: { expiresAt: exp.toISOString() },
      });

      return NextResponse.json({ ok: true, connection: updated });
    }

    const nextAuth = parsed.data.authMethod ?? (existing.authMethod === "api_key" ? "cli_oauth" : "api_key");
    const updated = await tenant.providers.upsert({
      provider,
      authMethod: nextAuth,
      encryptedSecret: existing.encryptedSecret,
      maskedPreview: existing.maskedPreview,
      accountEmail: existing.accountEmail,
      subscriptionPlan: existing.subscriptionPlan,
      cliSessionStatus: existing.cliSessionStatus === "disconnected" ? "connected" : existing.cliSessionStatus,
      expiresAt: nextAuth === "cli_oauth" ? existing.expiresAt ?? new Date(Date.now() + 90 * 86_400_000) : null,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "PROVIDER_AUTH_METHOD_SWITCHED",
      target: provider,
      metadata: { authMethod: nextAuth },
    });

    return NextResponse.json({ ok: true, connection: updated });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const session = await requireSession();
    const { provider: rawProvider } = await context.params;
    const providerParsed = providerParamSchema.safeParse(rawProvider);
    if (!providerParsed.success) {
      return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    }
    const provider: AIProviderId = providerParsed.data;
    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.providers.getByProvider(provider);
    if (!existing) {
      return NextResponse.json({ error: "Provider not found" }, { status: 404 });
    }

    await tenant.providers.upsert({
      provider,
      authMethod: existing.authMethod,
      encryptedSecret: null,
      maskedPreview: null,
      accountEmail: existing.accountEmail,
      subscriptionPlan: existing.subscriptionPlan,
      cliSessionStatus: "disconnected",
      expiresAt: null,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "PROVIDER_DISCONNECTED",
      target: provider,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
