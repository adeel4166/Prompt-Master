import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import { getMysqlDb } from "@/lib/server/db";
import { workspaces } from "@/lib/server/schema";
import { isModelAvailable } from "@/lib/server/model-catalog";
import { resolveJarvisModel } from "@/lib/server/jarvis-ceo";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

/** The model Jarvis thinks with. */
export async function GET() {
  try {
    const session = await requireSession();
    const rows = await getMysqlDb()!.select({ m: workspaces.jarvisModel }).from(workspaces).where(eq(workspaces.id, session.workspaceId)).limit(1);
    const active = await resolveJarvisModel(session.workspaceId);
    return NextResponse.json({ chosen: rows[0]?.m ?? null, active });
  } catch (err) {
    return errorResponse(err);
  }
}

const bodySchema = z.object({ model: z.string().trim().min(1).max(64).nullable() });

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    if (session.role === "Viewer") return NextResponse.json({ error: "Viewers cannot change Jarvis settings." }, { status: 403 });
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid model" }, { status: 400 });
    const model = parsed.data.model;
    if (model && !(await isModelAvailable(session.workspaceId, model))) {
      return NextResponse.json({ error: `"${model}" is not available from your connected providers.` }, { status: 400 });
    }
    await getMysqlDb()!.update(workspaces).set({ jarvisModel: model }).where(eq(workspaces.id, session.workspaceId));
    await withWorkspaceScope(session.workspaceId).auditLogs.insert({
      actor: session.name,
      action: "JARVIS_MODEL_UPDATED",
      target: "Jarvis",
      metadata: { model },
    });
    return NextResponse.json({ ok: true, chosen: model, active: await resolveJarvisModel(session.workspaceId) });
  } catch (err) {
    return errorResponse(err);
  }
}
