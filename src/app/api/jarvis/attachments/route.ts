import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { saveJarvisAttachment } from "@/lib/server/jarvis-attachments";
import { errorResponse } from "@/lib/server/http-errors";
import { rateLimit } from "@/lib/server/rate-limit";

/** POST /api/jarvis/attachments: upload one file (field "file") to share with Jarvis. */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const limited = await rateLimitUpload(session.userId);
    if (limited) return limited;
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "Missing file" }, { status: 400 });
    }
    try {
      const saved = await saveJarvisAttachment(session.workspaceId, session.userId, file as File);
      return NextResponse.json({ ok: true, attachment: saved }, { status: 201 });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }
  } catch (err) {
    return errorResponse(err);
  }
}

async function rateLimitUpload(userId: string): Promise<NextResponse | null> {
  const wait = rateLimit(`jarvis-upload:${userId}`, 60, 60 * 60 * 1000);
  if (wait === null) return null;
  return NextResponse.json({ error: `Too many uploads. Try again in ${wait}s.` }, { status: 429 });
}
