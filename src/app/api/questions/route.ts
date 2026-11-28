import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { notifyHumanQuestionCreated } from "@/lib/server/discord-notifier";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const createQuestionSchema = z.object({
  agentId: z.string().min(1),
  taskId: z.string().optional().nullable(),
  question: z.string().min(3).max(2000),
  context: z.string().min(1).max(4000),
  options: z.array(z.string()).optional(),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const rows = await tenant.humanQuestions.list();
  return NextResponse.json({
    questions: rows.map((q) => ({
      id: q.id,
      agentId: q.agentId,
      taskId: q.taskId,
      question: q.question,
      context: q.context,
      options: q.optionsJson ?? undefined,
      status: q.status === "answered" ? "answered" : "open",
      answer: q.answer ?? undefined,
      answeredBy: q.answeredBy ?? undefined,
      askedAt: q.createdAt.toISOString(),
      answeredAt: q.answeredAt?.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createQuestionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid human question payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const agent = await tenant.agents.getById(parsed.data.agentId);
    const created = await tenant.humanQuestions.create({
      id: `q-${crypto.randomBytes(4).toString("hex")}`,
      agentId: parsed.data.agentId,
      taskId: parsed.data.taskId ?? null,
      question: parsed.data.question,
      context: parsed.data.context,
      optionsJson: parsed.data.options ?? null,
      answer: null,
      status: "pending",
      answeredBy: null,
    });

    await notifyHumanQuestionCreated({
      workspaceId: session.workspaceId,
      questionId: created.id,
      agentName: agent?.name ?? created.agentId,
      question: created.question,
      context: created.context,
    }).catch(() => {});

    return NextResponse.json({ ok: true, question: created }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
