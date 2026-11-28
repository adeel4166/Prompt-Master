import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import { getMysqlDb } from "@/lib/server/db";
import { workspaces } from "@/lib/server/schema";
import { normalizeRoutingRules } from "@/lib/server/usage-analytics";
import { getWorkspaceModels } from "@/lib/server/model-catalog";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const modelId = z.string().trim().min(1).max(64).nullable();
const bodySchema = z.object({
  autoFallback: z.object({
    enabled: z.boolean(),
    thresholdPct: z.number().int().min(50).max(99),
    fallbackModel: modelId,
    exemptCritical: z.boolean().default(true),
  }),
  complexityRouting: z.object({
    enabled: z.boolean(),
    simpleModel: modelId,
    complexModel: modelId,
  }),
});

export async function GET() {
  try {
    const session = await requireSession();
    const rows = await getMysqlDb()!.select({ r: workspaces.routingRulesJson }).from(workspaces).where(eq(workspaces.id, session.workspaceId)).limit(1);
    return NextResponse.json({ rules: normalizeRoutingRules(rows[0]?.r) });
  } catch (err) {
    return errorResponse(err);
  }
}

/** Saves Smart Routing & Auto-Fallback rules. Every model must be in the workspace's live catalog. */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    if (session.role === "Viewer" || session.role === "Approver") {
      return NextResponse.json({ error: "Only Owners and Admins can change routing rules." }, { status: 403 });
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid routing rules", details: parsed.error.flatten() }, { status: 400 });
    const r = parsed.data;
    const catalog = await getWorkspaceModels(session.workspaceId);
    const known = new Set(catalog.groups.flatMap((g) => g.models.map((m) => m.id)));
    for (const [label, m, needed] of [
      ["Fallback model", r.autoFallback.fallbackModel, r.autoFallback.enabled],
      ["Simple-task model", r.complexityRouting.simpleModel, r.complexityRouting.enabled],
      ["Complex-task model", r.complexityRouting.complexModel, r.complexityRouting.enabled],
    ] as const) {
      if (needed && !m) return NextResponse.json({ error: `${label} is required when the rule is on.` }, { status: 400 });
      if (m && !known.has(m)) {
        return NextResponse.json({ error: `${label} "${m}" is not available from your connected providers. Refresh models and pick again.` }, { status: 400 });
      }
    }
    if (r.complexityRouting.enabled && !r.complexityRouting.simpleModel && !r.complexityRouting.complexModel) {
      return NextResponse.json({ error: "Pick at least one model for complexity routing." }, { status: 400 });
    }
    const rules = normalizeRoutingRules({ ...r, updatedAt: new Date().toISOString() });
    await getMysqlDb()!.update(workspaces).set({ routingRulesJson: rules }).where(eq(workspaces.id, session.workspaceId));
    await withWorkspaceScope(session.workspaceId).auditLogs.insert({
      actor: session.name,
      action: "ROUTING_RULES_UPDATED",
      target: "Smart Routing & Auto-Fallback",
      metadata: { autoFallback: rules.autoFallback, complexityRouting: rules.complexityRouting },
    });
    return NextResponse.json({ ok: true, rules });
  } catch (err) {
    return errorResponse(err);
  }
}
