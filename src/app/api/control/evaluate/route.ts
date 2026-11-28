import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { evaluateToolCall } from "@/lib/server/policy-engine";
import { errorResponse } from "@/lib/server/http-errors";

const evalSchema = z.object({
  agentId: z.string().min(1),
  toolName: z.string().min(1),
  args: z.record(z.string(), z.unknown()).optional().default({}),
  estimatedTokens: z.number().int().min(0).max(1_000_000).optional().default(0),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = evalSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid tool call evaluation request" }, { status: 400 });
    }

    const result = await evaluateToolCall(
      session.workspaceId,
      parsed.data.agentId,
      parsed.data.toolName,
      parsed.data.args,
      parsed.data.estimatedTokens
    );

    const status = result.decision === "allow" ? 200 : result.decision === "hold" ? 202 : 403;
    return NextResponse.json(result, { status });
  } catch (err) {
    return errorResponse(err);
  }
}
