import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { computeCliBinaryHash, encryptCliSessionMetadata } from "@/lib/server/crypto";
import {
  HOST_CLI_AUTH_DISABLED_MESSAGE,
  getCliSpec,
  hostCliAuthAllowed,
  readHostCliSessionInfo,
  verifyHostCliSession,
  type CliProvider,
} from "@/lib/server/provider-verify";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import type { AIProviderId } from "@/lib/types";
import { errorResponse } from "@/lib/server/http-errors";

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
      if (!hostCliAuthAllowed()) {
        return NextResponse.json({ error: HOST_CLI_AUTH_DISABLED_MESSAGE }, { status: 403 });
      }
      const spec = getCliSpec(provider as CliProvider);
      const info = readHostCliSessionInfo(spec);
      const check = info.credentialsPresent
        ? await verifyHostCliSession(spec)
        : ({ ok: false, error: `No ${spec.binary} CLI credentials found on this server.` } as const);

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

      const encryptedSecret = encryptCliSessionMetadata(
        {
          session_id: `cli-${provider}-${Date.now()}`,
          account_email: info.accountEmail ?? "",
          expires_at: "",
          cli_binary_hash: computeCliBinaryHash(provider, spec.binary),
          provider,
          subscription_plan: info.subscriptionPlan ?? undefined,
        },
        session.workspaceId
      );

      const updated = await tenant.providers.upsert({
        provider,
        authMethod: "cli_oauth",
        encryptedSecret,
        maskedPreview: existing.maskedPreview,
        accountEmail: info.accountEmail,
        subscriptionPlan: info.subscriptionPlan,
        cliSessionStatus: "connected",
        expiresAt: null,
      });

      await tenant.auditLogs.insert({
        actor: session.name,
        action: "PROVIDER_CLI_SESSION_REFRESHED",
        target: provider,
        metadata: { verified: true },
      });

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
            : "Link a verified CLI session via /api/providers/cli-auth (action: verify) to switch to CLI auth.",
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
