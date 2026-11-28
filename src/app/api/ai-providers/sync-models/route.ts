import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import { getWorkspaceModels, syncAllProviderModels } from "@/lib/server/model-catalog";
import { rateLimit } from "@/lib/server/rate-limit";

const bodySchema = z.object({ provider: z.enum(["claude", "gemini", "codex", "all"]).optional() }).optional();

/** Re-queries each connected provider's model list and stores it on ai_provider_connections. */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    const wait = rateLimit(`sync-models:${session.workspaceId}`, 10, 60_000);
    if (wait !== null) return NextResponse.json({ error: `Too many refreshes. Try again in ${wait}s.` }, { status: 429 });
    const only = parsed.data?.provider && parsed.data.provider !== "all" ? parsed.data.provider : undefined;
    const results = await syncAllProviderModels(session.workspaceId, only);
    const catalog = await getWorkspaceModels(session.workspaceId);
    return NextResponse.json({ ok: results.every((r) => r.ok), results, ...catalog });
  } catch (err) {
    return errorResponse(err);
  }
}
