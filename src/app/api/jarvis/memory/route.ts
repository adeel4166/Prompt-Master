import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { addJarvisMemory, deleteJarvisMemory, listJarvisMemories } from "@/lib/server/jarvis";
import { errorResponse } from "@/lib/server/http-errors";

/** The signed-in user's Jarvis long-term memory: GET list, POST add a note, DELETE ?id=... (or id=all). */
export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json({ memories: await listJarvisMemories(session.workspaceId, session.userId) });
  } catch (err) {
    return errorResponse(err);
  }
}

const addSchema = z.object({ content: z.string().trim().min(3).max(500) });

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const parsed = addSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Write a note of 3-500 characters." }, { status: 400 });
    await addJarvisMemory(session.workspaceId, session.userId, parsed.data.content, "user");
    return NextResponse.json({ memories: await listJarvisMemories(session.workspaceId, session.userId) });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireSession();
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (id !== "all" && !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 });
    await deleteJarvisMemory(session.workspaceId, session.userId, id);
    return NextResponse.json({ memories: await listJarvisMemories(session.workspaceId, session.userId) });
  } catch (err) {
    return errorResponse(err);
  }
}
