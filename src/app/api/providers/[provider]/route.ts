import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptCliSessionMetadata } from "@/lib/server/crypto";
import { cancelCliLogin, verifyWorkspaceCli, wipeWorkspaceCliHome, type CliProvider } from "@/lib/server/cli-sessions";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import type { AIProviderId } from "@/lib/types";
import { errorResponse } from "@/lib/server/http-errors";
import { syncProviderModelsInBackground } from "@/lib/server/model-catalog";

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
      if (existing.authMethod !== "cli_oauth") {
        return NextResponse.json({ error: "This provider is not connected with a CLI session." }, { status: 400 });
      }
      let check: { ok: true; text: string } | { ok: false; error: string };
      try {
        const meta = decryptCliSessionMetadata(existing.encryptedSecret ?? "", session.workspaceId);
        check = await verifyWorkspaceCli(session.workspaceId, provider as CliProvider, meta);
      } catch {
        check = { ok: false, error: "Stored CLI session could not be decrypted. Sign in again." };
      }

      if (!check.ok) {
        const updated = await tenant.providers.upsert({
          provider,
          authMethod: "cli_oauth",
          encryptedSecret: existing.encryptedSecret,
          maskedPreview: existing.maskedPreview,
          accountEmail: existing.accountEmail,
          subscriptionPlan: existing.subscriptionPlan,
          cliSessionStatus: "disconnected",
          expiresAt: null,
        });
        await tenant.auditLogs.insert({
          actor: session.name,
          action: "PROVIDER_CLI_SESSION_REFRESH_FAILED",
          target: provider,
          metadata: { error: check.error },
        });
        return NextResponse.json({ ok: false, error: check.error, connection: updated }, { status: 400 });
      }

      const updated = await tenant.providers.upsert({
        provider,
        authMethod: "cli_oauth",
        encryptedSecret: existing.encryptedSecret,
        maskedPreview: existing.maskedPreview,
        accountEmail: existing.accountEmail,
        subscriptionPlan: existing.subscriptionPlan,
        cliSessionStatus: "connected",
        expiresAt: existing.expiresAt,
      });

      await tenant.auditLogs.insert({
        actor: session.name,
        action: "PROVIDER_CLI_SESSION_REFRESHED",
        target: provider,
        metadata: { verified: true },
      });

      syncProviderModelsInBackground(session.workspaceId, provider);
      return NextResponse.json({ ok: true, connection: updated });
    }

    // switch_auth: the stored secret is either an API key or CLI session metadata, so switching method
    // without new, verified credentials would leave the connection pointing at the wrong secret type.
    const nextAuth = parsed.data.authMethod ?? (existing.authMethod === "api_key" ? "cli_oauth" : "api_key");
    if (nextAuth === existing.authMethod) {
      return NextResponse.json({ ok: true, connection: existing });
    }
    return NextResponse.json(
      {
        error:
          nextAuth === "api_key"
            ? "Save and verify an API key via POST /api/providers to switch this provider to API-key auth."
            : "Sign in with the CLI via /api/providers/cli-auth (action: start_login) to switch to CLI auth.",
      },
      { status: 400 }
    );
  } catch (err) {
    return errorResponse(err);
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

    if (provider === "anthropic" || provider === "openai" || provider === "google") {
      // Remove this workspace's CLI sign-in files too, so a logout really signs the CLI out.
      cancelCliLogin(session.workspaceId, provider);
      await wipeWorkspaceCliHome(session.workspaceId, provider);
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
    return errorResponse(err);
  }
}
