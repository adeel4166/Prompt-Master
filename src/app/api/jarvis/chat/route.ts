import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { askJarvisForWorkspace } from "@/lib/server/jarvis";
import { errorResponse } from "@/lib/server/http-errors";

const jarvisSchema = z.object({
  message: z.string().min(1).max(4000),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = jarvisSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Message is required" }, { status: 400 });
    }

    const res = await askJarvisForWorkspace(session.workspaceId, session.name, parsed.data.message);
    return NextResponse.json(res);
  } catch (err) {
    return errorResponse(err);
  }
}
