import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

/** Local Whisper service (scripts/stt-server.py, PM2: pm-stt). Free, private, writes Urdu in Urdu script. */
const LOCAL_STT_URL = process.env.JARVIS_STT_URL || "http://127.0.0.1:3019";
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

function extFor(type: string): string {
  if (type.includes("mp4") || type.includes("m4a") || type.includes("aac")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  return "webm";
}

/**
 * GET /api/jarvis/transcribe - warms up the local voice engine (loads the Whisper model in the
 * background) so the first voice command after a quiet period doesn't wait for the model to load.
 */
export async function GET() {
  try {
    await requireSession();
    const res = await fetch(`${LOCAL_STT_URL}/warm`, { method: "POST", signal: AbortSignal.timeout(3000) }).catch(() => null);
    return NextResponse.json({ ok: Boolean(res?.ok) });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * POST /api/jarvis/transcribe  (multipart: audio, lang)
 * Server-side speech-to-text, used whenever the browser's own speech recognition is missing or
 * blocked (Chrome/Edge/Firefox on iPhone report "service-not-allowed", Firefox has none, Siri off…).
 * Order: local Whisper on this server → workspace BYOK keys (OpenAI Whisper, Deepgram, ElevenLabs).
 */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const formData = await request.formData();
    const file = formData.get("audio");
    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: "Missing audio file" }, { status: 400 });
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: "Recording is too long (over 15 MB). Keep voice commands under a few minutes." }, { status: 413 });
    }

    const langRaw = String(formData.get("lang") ?? "en-US");
    const lang = /^[a-z]{2,3}(-[A-Z]{2})?$/.test(langRaw) ? langRaw : "en-US";
    const lang2 = lang.split("-")[0];
    const mime = file.type || "audio/webm";
    const buf = Buffer.from(await file.arrayBuffer());
    const failures: string[] = [];

    // 1. Local Whisper (no key needed)
    try {
      const res = await fetch(`${LOCAL_STT_URL}/transcribe?lang=${encodeURIComponent(lang2)}`, {
        method: "POST",
        headers: { "Content-Type": mime },
        body: buf,
        signal: AbortSignal.timeout(90_000),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (res.ok) return NextResponse.json({ transcript: (data.text ?? "").trim(), provider: "local_whisper" });
      failures.push(`Local voice engine: ${data.error ?? `HTTP ${res.status}`}`);
    } catch (err) {
      failures.push(`Local voice engine unavailable (${(err as Error).message})`);
    }

    // 2. BYOK fallbacks
    const tenant = withWorkspaceScope(session.workspaceId);
    const providers = await tenant.providers.list();
    const keyFor = (provider: string) => {
      const p = providers.find(
        (x) => x.provider === provider && x.authMethod === "api_key" && x.encryptedSecret && x.cliSessionStatus !== "disconnected"
      );
      if (!p?.encryptedSecret) return null;
      try {
        return decryptSecret(p.encryptedSecret, session.workspaceId).trim();
      } catch {
        return null;
      }
    };

    const openaiKey = keyFor("openai");
    if (openaiKey) {
      try {
        const out = new FormData();
        out.append("file", new Blob([buf], { type: mime }), `jarvis-command.${extFor(mime)}`);
        out.append("model", "whisper-1");
        out.append("language", lang2);
        const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: `Bearer ${openaiKey}` },
          body: out,
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { text?: string };
          return NextResponse.json({ transcript: (data.text ?? "").trim(), provider: "openai_whisper" });
        }
        failures.push(`OpenAI Whisper HTTP ${res.status}`);
      } catch (err) {
        failures.push(`OpenAI Whisper: ${(err as Error).message}`);
      }
    }

    const dgKey = keyFor("deepgram");
    if (dgKey) {
      try {
        const res = await fetch(
          `https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&${lang2 === "en" ? "language=en" : "detect_language=true"}`,
          {
            method: "POST",
            headers: { Authorization: `Token ${dgKey}`, "Content-Type": mime },
            body: buf,
            signal: AbortSignal.timeout(30_000),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
          const transcript = data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
          return NextResponse.json({ transcript, provider: "deepgram" });
        }
        failures.push(`Deepgram HTTP ${res.status}`);
      } catch (err) {
        failures.push(`Deepgram: ${(err as Error).message}`);
      }
    }

    const elKey = keyFor("elevenlabs");
    if (elKey) {
      try {
        const out = new FormData();
        out.append("model_id", "scribe_v1");
        out.append("file", new Blob([buf], { type: mime }), `jarvis-command.${extFor(mime)}`);
        const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
          method: "POST",
          headers: { "xi-api-key": elKey },
          body: out,
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { text?: string };
          return NextResponse.json({ transcript: (data.text ?? "").trim(), provider: "elevenlabs_scribe" });
        }
        failures.push(`ElevenLabs HTTP ${res.status}`);
      } catch (err) {
        failures.push(`ElevenLabs: ${(err as Error).message}`);
      }
    }

    console.error("[jarvis/transcribe] all engines failed:", failures.join(" | "));
    return NextResponse.json(
      { error: "Voice could not be converted to text right now. Please type your message, or try again in a moment." },
      { status: 502 }
    );
  } catch (err) {
    return errorResponse(err);
  }
}
