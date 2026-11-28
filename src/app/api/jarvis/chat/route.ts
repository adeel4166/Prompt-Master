import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { askJarvisForWorkspace } from "@/lib/server/jarvis";
import { errorResponse } from "@/lib/server/http-errors";
import { rateLimit } from "@/lib/server/rate-limit";

export const maxDuration = 600;

const jarvisSchema = z.object({
  message: z.string().max(8000).default(""),
  attachmentIds: z.array(z.string().uuid()).max(10).optional(),
});

/** POST /api/jarvis/chat - the signed-in user's own Jarvis (conversation is stored per user). */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const parsed = jarvisSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid message" }, { status: 400 });
    }
    const message = parsed.data.message.trim() || (parsed.data.attachmentIds?.length ? "Please look at the attached file(s)." : "");
    if (!message) return NextResponse.json({ error: "Message is required" }, { status: 400 });
    const wait = rateLimit(`jarvis-chat:${session.userId}`, 40, 10 * 60 * 1000);
    if (wait !== null) return NextResponse.json({ error: `Too many messages. Try again in ${wait}s.` }, { status: 429 });

    const res = await askJarvisForWorkspace(session.workspaceId, session.name, message, {
      userId: session.userId,
      attachmentIds: parsed.data.attachmentIds,
    });
    return NextResponse.json(res);
  } catch (err) {
    return errorResponse(err);
  }
}
