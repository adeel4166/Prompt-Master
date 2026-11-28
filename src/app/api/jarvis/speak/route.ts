import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { synthesizeJarvisSpeech } from "@/lib/server/jarvis-voice";

const speakSchema = z.object({
  text: z.string().min(1).max(1000),
  overridePrefs: z
    .object({
      mode: z.enum(["off", "platform", "byok"]).optional(),
      provider: z.enum(["elevenlabs", "deepgram", "cartesia", "openai"]).optional(),
      voiceId: z.string().optional(),
      speed: z.number().min(0.8).max(1.3).optional(),
    })
    .optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = speakSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Text is required" }, { status: 400 });
    }

    const result = await synthesizeJarvisSpeech(
      session.workspaceId,
      parsed.data.text,
      parsed.data.overridePrefs
    );

    if (result.kind === "off") {
      return NextResponse.json({ mode: "off" });
    }

    if (result.kind === "fallback") {
      return NextResponse.json({
        fallback: result.fallback,
        text: result.text,
        reason: result.reason,
      });
    }

    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "X-Voice-Provider": result.provider,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
