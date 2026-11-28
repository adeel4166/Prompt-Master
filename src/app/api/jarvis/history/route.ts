import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { clearJarvisConversation, listJarvisConversationForClient } from "@/lib/server/jarvis";
import { errorResponse } from "@/lib/server/http-errors";

/** GET: the signed-in user's saved Jarvis conversation. DELETE: start a new conversation. */
export async function GET() {
  try {
    const session = await requireSession();
    const messages = await listJarvisConversationForClient(session.workspaceId, session.userId);
    return NextResponse.json({ messages });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE() {
  try {
    const session = await requireSession();
    await clearJarvisConversation(session.workspaceId, session.userId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
