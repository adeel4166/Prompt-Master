import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { readJarvisAttachmentFile } from "@/lib/server/jarvis-attachments";
import { errorResponse } from "@/lib/server/http-errors";

/** GET /api/jarvis/attachments/:id: the uploader can view their own file (images inline, others as download). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await ctx.params;
    const file = await readJarvisAttachmentFile(session.workspaceId, session.userId, id);
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const inline = file.row.kind === "image" || file.row.kind === "pdf";
    const safeName = encodeURIComponent(file.row.fileName);
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.row.kind === "text" ? "text/plain; charset=utf-8" : file.row.mimeType,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${safeName}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
