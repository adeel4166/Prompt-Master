import { EdgeTTS } from "edge-tts-universal";
import { decryptSecret } from "./crypto";
import { getPlatformPlansRows } from "./super-admin";
import { withWorkspaceScope } from "./tenant-db";
import type { JarvisVoicePrefsJson } from "./schema";
import type { VoiceProviderId } from "@/lib/types";

export const DEFAULT_VOICE_PREFS: JarvisVoicePrefsJson = {
  mode: "off",
  provider: "openai",
  voiceId: "en-US-GuyNeural",
  speed: 1.0,
};

export const VOICE_PERSONAS = [
  { id: "en-US-GuyNeural", label: "Jarvis Executive (Male · US)", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-orion-en" },
  { id: "en-GB-RyanNeural", label: "Jarvis British (Male · UK)", openaiVoice: "echo", elevenVoice: "TxGEqnHWrfWFTfGW9XjX", deepgramModel: "aura-helios-en" },
  { id: "en-US-AriaNeural", label: "Athena Executive (Female · US)", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-asteria-en" },
  { id: "en-GB-SoniaNeural", label: "Clara Strategic (Female · UK)", openaiVoice: "shimmer", elevenVoice: "21m00Tcm4TlvDq8ikWAM", deepgramModel: "aura-luna-en" },
] as const;

export interface WorkspaceVoiceEntitlement {
  plan: "Free" | "Pro" | "Team";
  entitled: boolean;
  entitlementSource: "admin_enabled" | "admin_disabled" | "plan_included" | "plan_locked";
  override: "inherit" | "enabled" | "disabled";
  charsUsed: number;
  charLimit: number;
  prefs: JarvisVoicePrefsJson;
  byokKeys: Record<VoiceProviderId, { connected: boolean; maskedPreview: string | null }>;
}

export async function resolveWorkspaceVoiceEntitlement(
  workspaceId: string
): Promise<WorkspaceVoiceEntitlement> {
  const tenant = withWorkspaceScope(workspaceId);
  const [ws, plans, providers] = await Promise.all([
    tenant.workspace.get(),
    getPlatformPlansRows(),
    tenant.providers.list(),
  ]);

  const planName = ws?.plan ?? "Team";
  const planRow = plans.find((p) => p.id === planName);
  const planEnabled = planRow?.builtInVoiceEnabled ?? (planName !== "Free");
  const planLimit = planRow?.builtInVoiceCharLimit ?? (planName === "Team" ? 250_000 : planName === "Pro" ? 50_000 : 0);

  const override = ws?.builtInVoiceOverride ?? "inherit";
  let entitled = false;
  let entitlementSource: WorkspaceVoiceEntitlement["entitlementSource"] = "plan_locked";

  if (override === "enabled") {
    entitled = true;
    entitlementSource = "admin_enabled";
  } else if (override === "disabled") {
    entitled = false;
    entitlementSource = "admin_disabled";
  } else if (planEnabled) {
    entitled = true;
    entitlementSource = "plan_included";
  }

  const charLimit = override === "enabled" && planLimit === 0 ? 50_000 : planLimit;
  const charsUsed = ws?.builtInVoiceCharsUsed ?? 0;
  const prefs: JarvisVoicePrefsJson = {
    ...DEFAULT_VOICE_PREFS,
    ...(ws?.jarvisVoicePrefs ?? {}),
  };

  const voiceProviderIds: VoiceProviderId[] = ["elevenlabs", "deepgram", "cartesia", "openai"];
  const byokKeys = {} as Record<VoiceProviderId, { connected: boolean; maskedPreview: string | null }>;
  for (const pid of voiceProviderIds) {
    const conn = providers.find((p) => p.provider === pid);
    byokKeys[pid] = {
      connected: Boolean(conn && conn.cliSessionStatus !== "disconnected" && conn.encryptedSecret),
      maskedPreview: conn?.maskedPreview ?? null,
    };
  }

  return {
    plan: planName,
    entitled,
    entitlementSource,
    override,
    charsUsed,
    charLimit,
    prefs,
    byokKeys,
  };
}

function isRealKey(key: string): boolean {
  const t = key.trim();
  return t.length >= 16 && !t.startsWith("seeded-") && !t.includes("••") && !t.includes("...");
}

export type SynthesizeResult =
  | { kind: "off" }
  | { kind: "audio"; buffer: Buffer; contentType: string; provider: string }
  | { kind: "fallback"; fallback: "browser_tts"; text: string; reason: string };

export async function synthesizeJarvisSpeech(
  workspaceId: string,
  rawText: string,
  overridePrefs?: Partial<JarvisVoicePrefsJson>
): Promise<SynthesizeResult> {
  const text = rawText.replace(/[`*_#>-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!text) return { kind: "off" };

  const ent = await resolveWorkspaceVoiceEntitlement(workspaceId);
  const prefs: JarvisVoicePrefsJson = { ...ent.prefs, ...(overridePrefs ?? {}) };

  if (prefs.mode === "off") {
    return { kind: "off" };
  }

  const persona = VOICE_PERSONAS.find((v) => v.id === prefs.voiceId) ?? VOICE_PERSONAS[0];
  const tenant = withWorkspaceScope(workspaceId);

  // MODE 1: Built-in Platform Voice (Microsoft Edge Neural TTS)
  if (prefs.mode === "platform") {
    if (!ent.entitled) {
      return {
        kind: "fallback",
        fallback: "browser_tts",
        text,
        reason: "Built-in Platform Voice requires Pro/Team plan or Admin enablement.",
      };
    }
    if (ent.charLimit > 0 && ent.charsUsed + text.length > ent.charLimit) {
      return {
        kind: "fallback",
        fallback: "browser_tts",
        text,
        reason: "Monthly Built-in Platform Voice character limit reached.",
      };
    }

    try {
      const ratePct = Math.round((prefs.speed - 1) * 100);
      const rateStr = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
      const tts = new EdgeTTS(text, persona.id, { rate: rateStr });
      const result = await tts.synthesize();
      const arrayBuf = await result.audio.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);

      if (buffer.length < 100) {
        return { kind: "fallback", fallback: "browser_tts", text, reason: "Empty Edge TTS audio buffer." };
      }

      await tenant.workspace.update({
        builtInVoiceCharsUsed: ent.charsUsed + text.length,
      });
      await tenant.auditLogs.insert({
        actor: "Jarvis Voice Engine",
        action: "JARVIS_SPEAK_PLATFORM",
        target: persona.id,
        metadata: { chars: text.length, charsUsed: ent.charsUsed + text.length, charLimit: ent.charLimit },
      });

      return { kind: "audio", buffer, contentType: "audio/mpeg", provider: "platform_edge_tts" };
    } catch (err) {
      return {
        kind: "fallback",
        fallback: "browser_tts",
        text,
        reason: `Edge TTS unavailable: ${(err as Error).message.slice(0, 120)}`,
      };
    }
  }

  // MODE 2: BYOK Voice Provider (ElevenLabs, Deepgram, Cartesia, OpenAI)
  const conn = await tenant.providers.getByProvider(prefs.provider);
  if (!conn || conn.cliSessionStatus === "disconnected" || !conn.encryptedSecret) {
    return {
      kind: "fallback",
      fallback: "browser_tts",
      text,
      reason: `No API key configured for ${prefs.provider}.`,
    };
  }

  let apiKey = "";
  try {
    apiKey = decryptSecret(conn.encryptedSecret, workspaceId);
  } catch {
    return { kind: "fallback", fallback: "browser_tts", text, reason: "Failed to decrypt voice API key." };
  }

  if (!isRealKey(apiKey)) {
    return {
      kind: "fallback",
      fallback: "browser_tts",
      text,
      reason: `Demo/placeholder key for ${prefs.provider}; using browser TTS fallback.`,
    };
  }

  try {
    let audioRes: Response;
    if (prefs.provider === "openai") {
      audioRes = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "tts-1",
          input: text,
          voice: persona.openaiVoice,
          speed: prefs.speed,
          response_format: "mp3",
        }),
      });
    } else if (prefs.provider === "elevenlabs") {
      audioRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${persona.elevenVoice}`, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({ text, model_id: "eleven_turbo_v2_5" }),
      });
    } else if (prefs.provider === "deepgram") {
      audioRes = await fetch(`https://api.deepgram.com/v1/speak?model=${persona.deepgramModel}&encoding=mp3`, {
        method: "POST",
        headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
    } else {
      // Cartesia
      audioRes = await fetch("https://api.cartesia.ai/tts/bytes", {
        method: "POST",
        headers: {
          "X-API-Key": apiKey,
          "Cartesia-Version": "2024-06-10",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model_id: "sonic-english",
          transcript: text,
          voice: { mode: "id", id: "a0e99841-438c-4a64-b679-ae501e7d6091" },
          output_format: { container: "mp3", bit_rate: 128000, sample_rate: 44100 },
        }),
      });
    }

    if (!audioRes.ok) {
      return {
        kind: "fallback",
        fallback: "browser_tts",
        text,
        reason: `${prefs.provider} TTS returned HTTP ${audioRes.status}.`,
      };
    }

    const buffer = Buffer.from(await audioRes.arrayBuffer());
    await tenant.auditLogs.insert({
      actor: "Jarvis Voice Engine",
      action: `JARVIS_SPEAK_BYOK_${prefs.provider.toUpperCase()}`,
      target: persona.id,
      metadata: { chars: text.length },
    });

    return { kind: "audio", buffer, contentType: "audio/mpeg", provider: prefs.provider };
  } catch (err) {
    return {
      kind: "fallback",
      fallback: "browser_tts",
      text,
      reason: `${prefs.provider} TTS error: ${(err as Error).message.slice(0, 120)}`,
    };
  }
}
