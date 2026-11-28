import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import {
  computeCliBinaryHash,
  encryptCliSessionMetadata,
  encryptSecret,
  maskApiKey,
} from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import type { AIProviderConnection, AIProviderId } from "@/lib/types";

const PROVIDER_META: Record<AIProviderId, { name: string; cliCommand: string; defaultPlan: string }> = {
  anthropic: { name: "Anthropic Claude", cliCommand: "claude", defaultPlan: "Claude Max (Team)" },
  openai: { name: "OpenAI Codex", cliCommand: "codex login --device-auth", defaultPlan: "ChatGPT Plus / Codex Pro" },
  google: { name: "Google Gemini", cliCommand: "gemini", defaultPlan: "Google Cloud / Gemini Pro CLI" },
  elevenlabs: { name: "ElevenLabs Voice", cliCommand: "", defaultPlan: "ElevenLabs BYOK TTS" },
  deepgram: { name: "Deepgram Aura", cliCommand: "", defaultPlan: "Deepgram BYOK TTS" },
  cartesia: { name: "Cartesia Sonic", cliCommand: "", defaultPlan: "Cartesia BYOK TTS" },
};

const upsertProviderSchema = z.object({
  provider: z.enum(["anthropic", "openai", "google", "elevenlabs", "deepgram", "cartesia"]),
  authMethod: z.enum(["api_key", "cli_oauth"]),
  rawApiKey: z.string().optional(),
  apiKeyMasked: z.string().optional(),
  accountEmail: z.string().email().optional(),
  subscriptionPlan: z.string().max(120).optional(),
});

async function lightweightProviderPing(provider: AIProviderId, rawKey: string): Promise<"verified" | "format_ok"> {
  if (rawKey.length < 24 || rawKey.includes("...") || rawKey.includes("••")) return "format_ok";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    let url = "https://api.openai.com/v1/models";
    const headers: Record<string, string> = {};
    if (provider === "anthropic") {
      url = "https://api.anthropic.com/v1/models";
      headers["x-api-key"] = rawKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (provider === "openai") {
      headers["Authorization"] = `Bearer ${rawKey}`;
    } else {
      url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(rawKey)}`;
    }
    const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
    clearTimeout(timer);
    return res.ok ? "verified" : "format_ok";
  } catch {
    return "format_ok";
  }
}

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
  const expiresStr =
    row.authMethod === "cli_oauth"
      ? row.expiresAt?.toISOString() ?? new Date(Date.now() + 90 * 86_400_000).toISOString()
      : "Active Key (Permanent)";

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
    subscriptionPlan: row.subscriptionPlan ?? meta.defaultPlan,
    connectedAt: row.updatedAt.toISOString(),
    expiresAt: expiresStr,
    sessionExpiresAt: expiresStr,
    lastUsed: "Just now",
    lastValidatedAt: row.updatedAt.toISOString(),
  };
}

export async function GET() {
  const session = await requireSession();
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

    const { provider, authMethod, rawApiKey, apiKeyMasked, accountEmail, subscriptionPlan } = parsed.data;
    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.providers.getByProvider(provider);
    const meta = PROVIDER_META[provider];

    let encryptedSecret = existing?.encryptedSecret ?? null;
    let maskedPreview = existing?.maskedPreview ?? null;
    let expiresAt: Date | null = existing?.expiresAt ?? null;
    let pingStatus: "verified" | "format_ok" | "cli_session" = "cli_session";

    if (authMethod === "api_key") {
      const secretInput = rawApiKey?.trim() || apiKeyMasked?.trim();
      if (secretInput) {
        pingStatus = await lightweightProviderPing(provider, secretInput);
        encryptedSecret = encryptSecret(secretInput, session.workspaceId);
        maskedPreview = maskApiKey(secretInput, provider);
      }
      expiresAt = null;
    } else {
      const exp = new Date(Date.now() + 90 * 86_400_000);
      expiresAt = exp;
      const cliHash = computeCliBinaryHash(provider, meta.cliCommand);
      encryptedSecret = encryptCliSessionMetadata(
        {
          session_id: `sbx-${session.workspaceId.slice(0, 8)}-${provider}-${Date.now().toString(36).slice(-4)}`,
          account_email: accountEmail ?? existing?.accountEmail ?? session.email,
          expires_at: exp.toISOString(),
          cli_binary_hash: cliHash,
          provider,
          subscription_plan: subscriptionPlan ?? existing?.subscriptionPlan ?? meta.defaultPlan,
        },
        session.workspaceId
      );
    }

    const saved = await tenant.providers.upsert({
      provider,
      authMethod,
      encryptedSecret,
      maskedPreview,
      accountEmail: accountEmail ?? existing?.accountEmail ?? session.email,
      subscriptionPlan: subscriptionPlan ?? existing?.subscriptionPlan ?? meta.defaultPlan,
      cliSessionStatus: "connected",
      expiresAt,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: `PROVIDER_CREDENTIAL_SAVED:${authMethod.toUpperCase()}`,
      target: meta.name,
      metadata: {
        provider,
        authMethod,
        maskedPreview: authMethod === "api_key" ? maskedPreview : undefined,
        pingStatus,
      },
    });

    return NextResponse.json({
      ok: true,
      pingStatus,
      connection: toPublicConnection(saved),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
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
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
