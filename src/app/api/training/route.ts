import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { approveTrainingProposal, rollbackTrainingOrVersion } from "@/lib/server/golden-runner";
import { runHrEvaluationSweep } from "@/lib/server/hr-evaluator";
import { isAIGatewayError } from "@/lib/server/ai-gateway";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const trainingSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("queue"), agentId: z.string().min(1) }),
  z.object({
    action: z.literal("approve"),
    trainingId: z.string().min(1),
  }),
  z.object({
    action: z.literal("rollback"),
    trainingId: z.string().optional(),
    agentId: z.string().optional(),
    version: z.string().optional(),
  }),
]);

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const [proposals, goldenRuns] = await Promise.all([
    tenant.trainingProposals.list(),
    tenant.goldenTaskRuns.list(),
  ]);
  return NextResponse.json({ proposals, goldenRuns });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = trainingSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid training action" }, { status: 400 });

    if (parsed.data.action === "queue") {
      const summaries = await runHrEvaluationSweep(
        session.workspaceId,
        session.name,
        parsed.data.agentId
      );
      return NextResponse.json({ ok: true, summaries });
    }

    if (parsed.data.action === "approve") {
      const res = await approveTrainingProposal({
        workspaceId: session.workspaceId,
        proposalId: parsed.data.trainingId,
        actor: session.name,
      });
      if (res.blocked) {
        return NextResponse.json({ ok: false, blocked: true, error: res.reason, gate: res.gate }, { status: 409 });
      }
      return NextResponse.json({ ok: true, ...res });
    }

    const res = await rollbackTrainingOrVersion({
      workspaceId: session.workspaceId,
      proposalId: parsed.data.trainingId,
      agentId: parsed.data.agentId,
      targetVersion: parsed.data.version,
      actor: session.name,
    });
    return NextResponse.json(res);
  } catch (err) {
    // Provider not connected / misconfigured is a client-actionable condition, not a server crash.
    if (isAIGatewayError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.code === "PROVIDER_CALL_FAILED" ? 502 : 424 });
    }
    return errorResponse(err);
  }
}
