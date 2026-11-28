import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { askJarvisForWorkspace, type JarvisStreamEvent } from "@/lib/server/jarvis";
import { errorResponse } from "@/lib/server/http-errors";
import { rateLimit } from "@/lib/server/rate-limit";

export const maxDuration = 600;
export const dynamic = "force-dynamic";

const jarvisSchema = z.object({
  message: z.string().max(8000).default(""),
  attachmentIds: z.array(z.string().uuid()).max(10).optional(),
});

/**
 * POST /api/jarvis/chat/stream - same as /api/jarvis/chat, but streams the reply as NDJSON so the
 * page can show and speak Jarvis's answer while it is still being written:
 *   {"type":"delta","text":"..."}   visible reply text (tool/memory blocks removed)
 *   {"type":"status","text":"..."}  tool activity ("Working: assign task…")
 *   {"type":"done", ...JarvisReplyResult}  the final, saved reply (same shape as /api/jarvis/chat)
 *   {"type":"error","error":"..."}
 * The turn is saved on the server even if the browser disconnects mid-way.
 */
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

    const encoder = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (obj: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
          } catch {
            closed = true; // browser went away; keep working so the turn is still saved
          }
        };
        // First event right away: confirms to the page that the stream is open.
        send({ type: "open" });
        void askJarvisForWorkspace(session.workspaceId, session.name, message, {
          userId: session.userId,
          attachmentIds: parsed.data.attachmentIds,
          onEvent: (ev: JarvisStreamEvent) => send(ev),
        })
          .then((res) => send({ type: "done", ...res }))
          .catch((err: unknown) => send({ type: "error", error: (err as Error)?.message || "Jarvis failed to answer." }))
          .finally(() => {
            if (closed) return;
            closed = true;
            try {
              controller.close();
            } catch {}
          });
      },
      cancel() {
        closed = true;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        // no-transform keeps Next's gzip from buffering the stream; nginx already has buffering off.
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
