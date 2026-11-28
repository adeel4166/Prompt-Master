import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

/**
 * POST /api/jarvis/transcribe
 * Fallback speech-to-text for browsers without Web Speech API (e.g. Chrome on iOS).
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

    const tenant = withWorkspaceScope(session.workspaceId);
    const providers = await tenant.providers.list();

    // 1. Try Deepgram Nova-2 if connected
    const dg = providers.find((p) => p.provider === "deepgram" && p.authMethod === "api_key" && p.encryptedSecret);
    if (dg?.encryptedSecret) {
      const apiKey = decryptSecret(dg.encryptedSecret, session.workspaceId);
      const buf = Buffer.from(await file.arrayBuffer());
      const res = await fetch("https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true", {
        method: "POST",
        headers: {
          Authorization: `Token ${apiKey}`,
          "Content-Type": file.type || "audio/webm",
        },
        body: buf,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
        };
        const transcript = data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
        return NextResponse.json({ transcript, provider: "deepgram" });
      }
    }

    // 2. Try OpenAI Whisper if connected
    const oai = providers.find((p) => p.provider === "openai" && p.authMethod === "api_key" && p.encryptedSecret);
    if (oai?.encryptedSecret) {
      const apiKey = decryptSecret(oai.encryptedSecret, session.workspaceId);
      const outForm = new FormData();
      outForm.append("file", file, "jarvis-command.webm");
      outForm.append("model", "whisper-1");
      const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: outForm,
      });
      if (res.ok) {
        const data = (await res.json()) as { text?: string };
        return NextResponse.json({ transcript: (data.text ?? "").trim(), provider: "openai_whisper" });
      }
    }

    return NextResponse.json(
      {
        error:
          "No Deepgram or OpenAI BYOK key connected for server-side voice transcription. On iPhone, open this page in Safari (over HTTPS) for free built-in voice, or connect a Deepgram/OpenAI key in Voice Config.",
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
