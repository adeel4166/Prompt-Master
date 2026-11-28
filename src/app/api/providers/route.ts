import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret, encryptSecret, maskApiKey } from "@/lib/server/crypto";
import { verifyProviderApiKey } from "@/lib/server/provider-verify";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { cancelCliLogin, wipeWorkspaceCliHome } from "@/lib/server/cli-sessions";
import type { AIProviderConnection, AIProviderId } from "@/lib/types";
import { errorResponse } from "@/lib/server/http-errors";
import { syncProviderModelsInBackground } from "@/lib/server/model-catalog";

const PROVIDER_META: Record<AIProviderId, { name: string; cliCommand: string }> = {
  anthropic: { name: "Anthropic Claude", cliCommand: "claude" },
  openai: { name: "OpenAI Codex", cliCommand: "codex login --device-auth" },
  google: { name: "Google Gemini", cliCommand: "gemini" },
  elevenlabs: { name: "ElevenLabs Voice", cliCommand: "" },
  deepgram: { name: "Deepgram Aura", cliCommand: "" },
  cartesia: { name: "Cartesia Sonic", cliCommand: "" },
};

const upsertProviderSchema = z.object({
  provider: z.enum(["anthropic", "openai", "google", "elevenlabs", "deepgram", "cartesia"]),
  authMethod: z.enum(["api_key", "cli_oauth"]),
  rawApiKey: z.string().optional(),
  apiKeyMasked: z.string().optional(),
  accountEmail: z.string().email().optional(),
  subscriptionPlan: z.string().max(120).optional(),
});

function toPublicConnection(row: {
  id: string;
  provider: AIProviderId;
  authMethod: "api_key" | "cli_oauth";
  maskedPreview: string | null;
  accountEmail: string | null;
  subscriptionPlan: string | null;
  cliSessionStatus: "connected" | "expiring_soon" | "disconnected";
  expiresAt: Date | null;
  updatedAt: Date;
}): AIProviderConnection {
  const meta = PROVIDER_META[row.provider];
  // Only report an expiry that is actually known (from the CLI credential file); API keys do not expire.
  const expiresStr = row.authMethod === "cli_oauth" ? row.expiresAt?.toISOString() ?? "" : "";

  return {
    id: row.id,
    providerId: row.provider,
    name: meta.name,
    providerName: meta.name,
    cliCommand: meta.cliCommand,
    authMethod: row.authMethod,
    status: row.cliSessionStatus,
    cliSessionStatus: row.cliSessionStatus,
    apiKeyMasked: row.maskedPreview ?? undefined,
    accountEmail: row.accountEmail ?? undefined,
    subscriptionPlan: row.subscriptionPlan ?? undefined,
    connectedAt: row.updatedAt.toISOString(),
    expiresAt: expiresStr,
    sessionExpiresAt: expiresStr || undefined,
    lastUsed: "",
    lastValidatedAt: row.updatedAt.toISOString(),
  };
}

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const rows = await tenant.providers.list();
  return NextResponse.json({
    providers: rows.map(toPublicConnection),
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = upsertProviderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid provider credential payload", details: parsed.error.flatten() }, { status: 400 });
    }

    const { provider, authMethod, rawApiKey, apiKeyMasked, subscriptionPlan } = parsed.data;
    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.providers.getByProvider(provider);
    const meta = PROVIDER_META[provider];

    if (authMethod === "cli_oauth") {
      // CLI sessions can only be linked through the real CLI verification flow.
      return NextResponse.json(
        { error: "CLI subscription sessions must be linked via /api/providers/cli-auth (action: verify)." },
        { status: 400 }
      );
    }

    // Legacy clients send the raw key in `apiKeyMasked`; verifyProviderApiKey rejects real masked previews.
    let secretInput = rawApiKey?.trim() || apiKeyMasked?.trim() || "";
    if (!secretInput && existing?.encryptedSecret && existing.authMethod === "api_key") {
      try {
        secretInput = decryptSecret(existing.encryptedSecret, session.workspaceId);
      } catch {
        return NextResponse.json({ error: "Stored API key could not be decrypted. Paste the key again." }, { status: 400 });
      }
    }
    if (!secretInput) {
      return NextResponse.json({ error: `An API key is required to connect ${meta.name}.` }, { status: 400 });
    }

    const verification = await verifyProviderApiKey(provider, secretInput);
    if (!verification.ok) {
      return NextResponse.json({ error: verification.error, pingStatus: "failed" }, { status: 400 });
    }
    const pingStatus = "verified" as const;
    const encryptedSecret = encryptSecret(secretInput, session.workspaceId);
    const maskedPreview = maskApiKey(secretInput, provider);

    const saved = await tenant.providers.upsert({
      provider,
      authMethod: "api_key",
      encryptedSecret,
      maskedPreview,
      accountEmail: null,
      subscriptionPlan: subscriptionPlan?.trim() || null,
      cliSessionStatus: "connected",
      expiresAt: null,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: `PROVIDER_CREDENTIAL_SAVED:${authMethod.toUpperCase()}`,
      target: meta.name,
      metadata: {
        provider,
        authMethod,
        maskedPreview,
        pingStatus,
      },
    });

    syncProviderModelsInBackground(session.workspaceId, provider);
    return NextResponse.json({
      ok: true,
      pingStatus,
      connection: toPublicConnection(saved),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireSession();
    const url = new URL(request.url);
    const provider = url.searchParams.get("provider") as AIProviderId | null;
    if (!provider || !(provider in PROVIDER_META)) {
      return NextResponse.json({ error: "Valid provider query param required." }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const meta = PROVIDER_META[provider];
    if (provider === "anthropic" || provider === "openai" || provider === "google") {
      // Remove this workspace's CLI sign-in files too, so a logout really signs the CLI out.
      cancelCliLogin(session.workspaceId, provider);
      await wipeWorkspaceCliHome(session.workspaceId, provider);
    }
    await tenant.providers.upsert({
      provider,
      authMethod: "api_key",
      encryptedSecret: null,
      maskedPreview: null,
      accountEmail: null,
      subscriptionPlan: null,
      cliSessionStatus: "disconnected",
      expiresAt: null,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "PROVIDER_LOGGED_OUT",
      target: meta.name,
      metadata: { provider },
    });

    return NextResponse.json({ ok: true, provider, status: "disconnected" });
  } catch (err) {
    return errorResponse(err);
  }
}
