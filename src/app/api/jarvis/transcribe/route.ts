import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

/**
 * POST /api/jarvis/transcribe
 * Server-side speech-to-text for browsers without Web Speech API (e.g. Chrome on iOS).
 * Uses the workspace's encrypted Deepgram or OpenAI BYOK key if connected.
 */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const formData = await request.formData();
    const file = formData.get("audio");
    if (!file || !(file instanceof Blob)) {
      return NextResponse.json({ error: "Missing audio file" }, { status: 400 });
    }

    const langRaw = String(formData.get("lang") ?? "en-US");
    const lang = /^[a-z]{2,3}(-[A-Z]{2})?$/.test(langRaw) ? langRaw : "en-US";
    const lang2 = lang.split("-")[0];
    const tenant = withWorkspaceScope(session.workspaceId);
    const providers = await tenant.providers.list();

    const failures: string[] = [];

    // 1. Deepgram Nova-2 if connected
    const dg = providers.find(
      (p) => p.provider === "deepgram" && p.authMethod === "api_key" && p.encryptedSecret && p.cliSessionStatus !== "disconnected"
    );
    const whisperAvailable = providers.some(
      (p) => p.provider === "openai" && p.authMethod === "api_key" && p.encryptedSecret && p.cliSessionStatus !== "disconnected"
    );
    if (dg?.encryptedSecret && !(lang2 !== "en" && whisperAvailable)) {
      try {
        const apiKey = decryptSecret(dg.encryptedSecret, session.workspaceId);
        const buf = Buffer.from(await file.arrayBuffer());
        const res = await fetch(`https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&${lang2 === "en" ? "language=en" : "detect_language=true"}`, {
          method: "POST",
          headers: {
            Authorization: `Token ${apiKey}`,
            "Content-Type": file.type || "audio/webm",
          },
          body: buf,
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
          };
          const transcript = data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
          return NextResponse.json({ transcript, provider: "deepgram" });
        }
        failures.push(`Deepgram HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
      } catch (err) {
        failures.push(`Deepgram request failed: ${(err as Error).message}`);
      }
    }

    // 2. OpenAI Whisper if connected
    const oai = providers.find(
      (p) => p.provider === "openai" && p.authMethod === "api_key" && p.encryptedSecret && p.cliSessionStatus !== "disconnected"
    );
    if (oai?.encryptedSecret) {
      try {
        const apiKey = decryptSecret(oai.encryptedSecret, session.workspaceId);
        const outForm = new FormData();
        outForm.append("file", file, "jarvis-command.webm");
        outForm.append("model", "whisper-1");
        outForm.append("language", lang2);
        const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}` },
          body: outForm,
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { text?: string };
          return NextResponse.json({ transcript: (data.text ?? "").trim(), provider: "openai_whisper" });
        }
        failures.push(`OpenAI Whisper HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
      } catch (err) {
        failures.push(`OpenAI Whisper request failed: ${(err as Error).message}`);
      }
    }

    if (failures.length > 0) {
      return NextResponse.json({ error: `Transcription failed. ${failures.join(" | ")}` }, { status: 502 });
    }

    return NextResponse.json(
      {
        error:
          "No Deepgram or OpenAI BYOK key connected for server-side voice transcription. On iPhone, open this page in Safari (over HTTPS) for free built-in voice, or connect a Deepgram/OpenAI key in Voice Config.",
      },
      { status: 400 }
    );
  } catch (err) {
    return errorResponse(err);
  }
}
