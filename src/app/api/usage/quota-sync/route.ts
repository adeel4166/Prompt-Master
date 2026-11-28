import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import { rateLimit } from "@/lib/server/rate-limit";
import { syncQuotas } from "@/lib/server/usage-quota";

const bodySchema = z.object({ provider: z.enum(["claude", "gemini", "codex", "all"]).default("all") });

/** Immediate live plan-quota refresh; persists quota_snapshot_json + last_synced_at. */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    const wait = rateLimit(`quota-sync:${session.workspaceId}`, 6, 60_000);
    if (wait !== null) return NextResponse.json({ error: `Too many refreshes. Try again in ${wait}s.` }, { status: 429 });
    const quotas = await syncQuotas(session.workspaceId, parsed.data.provider, true);
    return NextResponse.json({ ok: true, quotas, syncedAt: new Date().toISOString() });
  } catch (err) {
    return errorResponse(err);
  }
}
