import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { computeTextEmbedding } from "@/lib/server/knowledge-rag";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const patchDocSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().min(1).max(50_000).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchDocSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid patch" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.knowledgeDocs.getById(id);
    if (!existing) return NextResponse.json({ error: "Document not found" }, { status: 404 });

    const nextTitle = parsed.data.title?.trim() ?? existing.title;
    const nextContent = parsed.data.content?.trim() ?? existing.content;
    const updated = await tenant.knowledgeDocs.update(id, {
      title: nextTitle,
      content: nextContent,
      embeddingJson: computeTextEmbedding(`${nextTitle} ${nextContent}`),
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "KNOWLEDGE_DOC_UPDATED",
      target: `${id} — ${nextTitle}`,
    });

    return NextResponse.json({ ok: true, doc: updated });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await context.params;
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.knowledgeDocs.remove(id);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "KNOWLEDGE_DOC_DELETED",
    target: id,
  });
  return NextResponse.json({ ok: true, id });
}
