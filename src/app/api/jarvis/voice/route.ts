import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { encryptSecret, maskApiKey } from "@/lib/server/crypto";
import { resolveWorkspaceVoiceEntitlement } from "@/lib/server/jarvis-voice";
import { verifyProviderApiKey } from "@/lib/server/provider-verify";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const saveVoiceSchema = z.object({
  prefs: z
    .object({
      mode: z.enum(["off", "browser", "platform", "byok"]),
      provider: z.enum(["elevenlabs", "deepgram", "cartesia", "openai"]),
      voiceId: z.string().min(1).max(80),
      speed: z.number().min(0.8).max(1.3),
      urduVoiceId: z.string().min(1).max(80).optional(),
      autoLanguage: z.boolean().optional(),
      listenLang: z.string().min(2).max(16).optional(),
      autoSpeak: z.boolean().optional(),
    })
    .optional(),
  saveByokKey: z
    .object({
      provider: z.enum(["elevenlabs", "deepgram", "cartesia", "openai"]),
      apiKey: z.string().min(8).max(300),
    })
    .optional(),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const entitlement = await resolveWorkspaceVoiceEntitlement(session.workspaceId);
  return NextResponse.json(entitlement);
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = saveVoiceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid voice settings payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);

    if (parsed.data.saveByokKey) {
      const { provider, apiKey } = parsed.data.saveByokKey;
      const verification = await verifyProviderApiKey(provider, apiKey.trim());
      if (!verification.ok) {
        return NextResponse.json({ error: verification.error }, { status: 400 });
      }
      const existing = await tenant.providers.getByProvider(provider);
      const encryptedSecret = encryptSecret(apiKey.trim(), session.workspaceId);
      const maskedPreview = maskApiKey(apiKey.trim(), provider);
      await tenant.providers.upsert({
        provider,
        authMethod: "api_key",
        encryptedSecret,
        maskedPreview,
        accountEmail: null,
        subscriptionPlan: existing?.subscriptionPlan ?? null,
        cliSessionStatus: "connected",
        expiresAt: null,
      });
      await tenant.auditLogs.insert({
        actor: session.name,
        action: "VOICE_BYOK_KEY_SAVED",
        target: `${provider} (${maskedPreview})`,
      });
    }

    if (parsed.data.prefs) {
      await tenant.workspace.update({ jarvisVoicePrefs: parsed.data.prefs });
      await tenant.auditLogs.insert({
        actor: session.name,
        action: "JARVIS_VOICE_PREFS_UPDATED",
        target: `${parsed.data.prefs.mode} / ${parsed.data.prefs.provider}`,
        metadata: parsed.data.prefs,
      });
    }

    const updated = await resolveWorkspaceVoiceEntitlement(session.workspaceId);
    return NextResponse.json({ ok: true, ...updated });
  } catch (err) {
    return errorResponse(err);
  }
}
