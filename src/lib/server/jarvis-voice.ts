import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { eq, sql } from "drizzle-orm";
import { decryptSecret } from "./crypto";
import { getMysqlDb } from "./db";
import { workspaces } from "./schema";
import { getPlatformPlansRows } from "./super-admin";
import { withWorkspaceScope } from "./tenant-db";
import type { JarvisVoicePrefsJson } from "./schema";
import type { VoiceProviderId } from "@/lib/types";
import {
  DEFAULT_ENGLISH_VOICE,
  DEFAULT_URDU_VOICE,
  cleanTextForSpeech,
  findVoice,
  pickVoiceForText,
} from "@/lib/voice-catalog";

export const DEFAULT_VOICE_PREFS: JarvisVoicePrefsJson = {
  mode: "browser",
  provider: "openai",
  voiceId: DEFAULT_ENGLISH_VOICE,
  urduVoiceId: DEFAULT_URDU_VOICE,
  autoLanguage: true,
  listenLang: "en-US",
  autoSpeak: true,
  speed: 1.0,
};

/** Python edge-tts CLI (the maintained implementation; the old JS client hangs against the current service). */
const EDGE_TTS_BIN = process.env.EDGE_TTS_BIN || "/opt/pm-edge-tts/bin/edge-tts";

export function isPlatformVoiceInstalled(): boolean {
  try {
    fs.accessSync(EDGE_TTS_BIN, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The neural voice service often drops a request ("No audio was received"); retry with backoff. */
async function edgeTtsSynthesize(text: string, voice: string, speed: number): Promise<Buffer> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const buf = await edgeTtsOnce(text, voice, speed);
      if (buf.length > 0) return buf;
      lastErr = new Error("empty audio");
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 350 + attempt * 450));
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function edgeTtsOnce(text: string, voice: string, speed: number): Promise<Buffer> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pm-tts-"));
  const textFile = path.join(dir, "in.txt");
  const outFile = path.join(dir, "out.mp3");
  try {
    await fsp.writeFile(textFile, text, "utf8");
    const ratePct = Math.round((speed - 1) * 100);
    const rate = `${ratePct >= 0 ? "+" : ""}${ratePct}%`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(EDGE_TTS_BIN, ["--voice", voice, `--rate=${rate}`, "-f", textFile, "--write-media", outFile], {
        stdio: ["ignore", "ignore", "pipe"],
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: os.tmpdir(), LANG: "C.UTF-8" } as unknown as NodeJS.ProcessEnv,
      });
      let stderr = "";
      child.stderr?.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("timed out after 45s"));
      }, 45_000);
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`exit ${code}: ${stderr.trim().split("\n").pop()?.slice(0, 200) ?? ""}`));
      });
    });
    return await fsp.readFile(outFile);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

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

  if (!ws) throw new Error("Workspace not found.");
  const planName = ws.plan;
  // Entitlements come only from the platform_plans configuration; a missing plan row grants nothing.
  const planRow = plans.find((p) => p.id === planName);
  const planEnabled = planRow?.builtInVoiceEnabled ?? false;
  const planLimit = planRow?.builtInVoiceCharLimit ?? 0;

  const override = ws.builtInVoiceOverride ?? "inherit";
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

  // 0 = no character cap configured for this plan.
  const charLimit = planLimit;
  const charsUsed = ws.builtInVoiceCharsUsed ?? 0;
  const stored = ws.jarvisVoicePrefs;
  const prefs: JarvisVoicePrefsJson = {
    ...DEFAULT_VOICE_PREFS,
    // Built-in neural voice is the default when the plan (or an admin) includes it.
    mode: entitled && isPlatformVoiceInstalled() ? "platform" : "browser",
    ...(stored ?? {}),
  };
  if (!findVoice(prefs.voiceId)) prefs.voiceId = DEFAULT_ENGLISH_VOICE;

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

export type SynthesizeResult =
  | { kind: "off" }
  | { kind: "browser"; text: string; lang: string }
  | { kind: "audio"; buffer: Buffer; contentType: string; provider: string; note?: string }
  | { kind: "error"; status: number; reason: string };

/**
 * Atomic usage counter. Jarvis voices a streamed reply sentence by sentence, so several /speak
 * requests run at once; a read-then-write update would lose counts.
 */
async function addVoiceChars(workspaceId: string, chars: number): Promise<void> {
  const db = getMysqlDb();
  if (!db) {
    const tenant = withWorkspaceScope(workspaceId);
    const ws = await tenant.workspace.get();
    await tenant.workspace.update({ builtInVoiceCharsUsed: (ws?.builtInVoiceCharsUsed ?? 0) + chars });
    return;
  }
  await db
    .update(workspaces)
    .set({ builtInVoiceCharsUsed: sql`${workspaces.builtInVoiceCharsUsed} + ${chars}` })
    .where(eq(workspaces.id, workspaceId));
}

export async function synthesizeJarvisSpeech(
  workspaceId: string,
  rawText: string,
  overridePrefs?: Partial<JarvisVoicePrefsJson>
): Promise<SynthesizeResult> {
  const text = cleanTextForSpeech(rawText).slice(0, 1500);
  if (!text) return { kind: "off" };

  const ent = await resolveWorkspaceVoiceEntitlement(workspaceId);
  const prefs: JarvisVoicePrefsJson = { ...ent.prefs, ...(overridePrefs ?? {}) };

  if (prefs.mode === "off") {
    return { kind: "off" };
  }
  if (prefs.mode === "browser") {
    // Spoken on the user's device by the browser; nothing to synthesize on the server.
    return { kind: "browser", text, lang: pickVoiceForText(text, prefs).lang };
  }

  const persona = pickVoiceForText(text, prefs);
  const tenant = withWorkspaceScope(workspaceId);

  // MODE 1: Built-in Platform Voice (Microsoft Edge Neural TTS)
  if (prefs.mode === "platform") {
    if (!ent.entitled) {
      return {
        kind: "error",
        status: 403,
        reason: `Built-in Platform Voice is not included in the ${ent.plan} plan (or was disabled by an admin).`,
      };
    }
    if (ent.charLimit > 0 && ent.charsUsed + text.length > ent.charLimit) {
      return {
        kind: "error",
        status: 429,
        reason: `Monthly Built-in Platform Voice character limit reached (${ent.charsUsed.toLocaleString()}/${ent.charLimit.toLocaleString()}).`,
      };
    }

    try {
      const buffer = await edgeTtsSynthesize(text, persona.id, prefs.speed);
      if (buffer.length < 100) {
        return { kind: "error", status: 502, reason: "Built-in voice returned empty audio." };
      }

      await addVoiceChars(workspaceId, text.length);
      await tenant.auditLogs.insert({
        actor: "Jarvis Voice Engine",
        action: "JARVIS_SPEAK_PLATFORM",
        target: persona.id,
        metadata: { chars: text.length, charsUsed: ent.charsUsed + text.length, charLimit: ent.charLimit },
      });

      return { kind: "audio", buffer, contentType: "audio/mpeg", provider: "platform_edge_tts" };
    } catch (err) {
      return { kind: "error", status: 502, reason: `Built-in voice failed: ${(err as Error).message.slice(0, 200)}` };
    }
  }

  // MODE 2: BYOK Voice Provider (ElevenLabs, Deepgram, Cartesia, OpenAI)
  const byok = await synthesizeByok(workspaceId, text, prefs, persona);
  if (byok.kind !== "error") return byok;

  // The user's own voice key failed (quota used up, key revoked, provider outage). Fall back to the
  // built-in neural voice in the same persona so Jarvis keeps speaking, before trying the device voice.
  if (isPlatformVoiceInstalled() && ent.entitled && (ent.charLimit <= 0 || ent.charsUsed + text.length <= ent.charLimit)) {
    try {
      const buffer = await edgeTtsSynthesize(text, persona.id, prefs.speed);
      if (buffer.length >= 100) {
        await addVoiceChars(workspaceId, text.length);
        return { kind: "audio", buffer, contentType: "audio/mpeg", provider: "platform_edge_tts_fallback", note: byok.reason };
      }
    } catch {
      // fall through to the original error
    }
  }
  return byok;
}

async function synthesizeByok(
  workspaceId: string,
  text: string,
  prefs: JarvisVoicePrefsJson,
  persona: ReturnType<typeof pickVoiceForText>
): Promise<SynthesizeResult> {
  const tenant = withWorkspaceScope(workspaceId);
  const conn = await tenant.providers.getByProvider(prefs.provider);
  if (!conn || conn.cliSessionStatus === "disconnected" || !conn.encryptedSecret || conn.authMethod !== "api_key") {
    return { kind: "error", status: 400, reason: `No ${prefs.provider} API key is connected for voice.` };
  }

  let apiKey = "";
  try {
    apiKey = decryptSecret(conn.encryptedSecret, workspaceId).trim();
  } catch {
    return { kind: "error", status: 500, reason: `Failed to decrypt the ${prefs.provider} API key.` };
  }

  try {
    let audioRes: Response;
    const signal = AbortSignal.timeout(30_000);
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
        signal,
      });
    } else if (prefs.provider === "elevenlabs") {
      audioRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${persona.elevenVoice}`, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({ text, model_id: persona.lang.startsWith("en") ? "eleven_turbo_v2_5" : "eleven_multilingual_v2" }),
        signal,
      });
    } else if (prefs.provider === "deepgram") {
      if (!persona.deepgramModel) {
        return { kind: "error", status: 400, reason: `Deepgram Aura has no ${persona.language} voice. Use the built-in voice or OpenAI/ElevenLabs for this language.` };
      }
      audioRes = await fetch(`https://api.deepgram.com/v1/speak?model=${persona.deepgramModel}&encoding=mp3`, {
        method: "POST",
        headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal,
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
          model_id: persona.lang.startsWith("en") ? "sonic-english" : "sonic-multilingual",
          transcript: text,
          voice: { mode: "id", id: "a0e99841-438c-4a64-b679-ae501e7d6091" },
          output_format: { container: "mp3", bit_rate: 128000, sample_rate: 44100 },
        }),
        signal,
      });
    }

    if (!audioRes.ok) {
      const errBody = (await audioRes.text().catch(() => "")).slice(0, 200);
      return {
        kind: "error",
        status: 502,
        reason: `${prefs.provider} TTS returned HTTP ${audioRes.status}${errBody ? `: ${errBody}` : ""}`,
      };
    }

    const buffer = Buffer.from(await audioRes.arrayBuffer());
    if (buffer.length < 100) {
      return { kind: "error", status: 502, reason: `${prefs.provider} TTS returned an empty audio buffer.` };
    }
    await tenant.auditLogs.insert({
      actor: "Jarvis Voice Engine",
      action: `JARVIS_SPEAK_BYOK_${prefs.provider.toUpperCase()}`,
      target: persona.id,
      metadata: { chars: text.length },
    });

    return { kind: "audio", buffer, contentType: "audio/mpeg", provider: prefs.provider };
  } catch (err) {
    return { kind: "error", status: 502, reason: `${prefs.provider} TTS request failed: ${(err as Error).message.slice(0, 200)}` };
  }
}
