import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { runHrEvaluationSweep } from "@/lib/server/hr-evaluator";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const runSchema = z.object({
  agentId: z.string().optional(),
});

export async function GET() {
  const session = await requireSession();
  const tenant = withWorkspaceScope(session.workspaceId);
  const evaluations = await tenant.hrEvaluations.list();
  return NextResponse.json({ evaluations });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json().catch(() => ({}));
    const parsed = runSchema.safeParse(body);
    const summaries = await runHrEvaluationSweep(
      session.workspaceId,
      session.name,
      parsed.success ? parsed.data.agentId : undefined
    );
    return NextResponse.json({ ok: true, summaries });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
