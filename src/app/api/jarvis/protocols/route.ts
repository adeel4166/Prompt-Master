import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import {
  createJarvisProtocol,
  deleteJarvisProtocol,
  listJarvisProtocols,
  reorderJarvisProtocols,
  resetJarvisProtocols,
  updateJarvisProtocol,
} from "@/lib/server/jarvis-protocols";

/**
 * The signed-in user's Executive Protocols (one-click Jarvis commands).
 * GET list · POST {action: create|update|delete|reorder|reset, ...}
 */
export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json({ protocols: await listJarvisProtocols(session.workspaceId, session.userId) });
  } catch (err) {
    return errorResponse(err);
  }
}

const fields = {
  label: z.string().trim().min(2, "Name needs at least 2 characters").max(60),
  command: z.string().trim().min(3, "Command needs at least 3 characters").max(1000),
  icon: z.string().max(24),
  pinned: z.boolean(),
};
const id = z.string().regex(/^[0-9a-f-]{36}$/i, "Invalid id");

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), ...fields }),
  z.object({
    action: z.literal("update"),
    id,
    label: fields.label.optional(),
    command: fields.command.optional(),
    icon: fields.icon.optional(),
    pinned: fields.pinned.optional(),
  }),
  z.object({ action: z.literal("delete"), id }),
  z.object({ action: z.literal("reorder"), ids: z.array(id).max(60) }),
  z.object({ action: z.literal("reset") }),
]);

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
    }
    const b = parsed.data;
    const { workspaceId, userId } = session;
    try {
      if (b.action === "create") await createJarvisProtocol(workspaceId, userId, b);
      else if (b.action === "update") await updateJarvisProtocol(workspaceId, userId, b.id, b);
      else if (b.action === "delete") await deleteJarvisProtocol(workspaceId, userId, b.id);
      else if (b.action === "reorder") await reorderJarvisProtocols(workspaceId, userId, b.ids);
      else await resetJarvisProtocols(workspaceId, userId);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }
    return NextResponse.json({ protocols: await listJarvisProtocols(workspaceId, userId) });
  } catch (err) {
    return errorResponse(err);
  }
}
