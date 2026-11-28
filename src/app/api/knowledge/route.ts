import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { computeTextEmbedding, retrieveRelevantKnowledge } from "@/lib/server/knowledge-rag";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const createDocSchema = z.object({
  title: z.string().min(1).max(200),
  category: z.enum([
    "Coding Standards",
    "Architecture",
    "Project Memory",
    "Runbooks",
    "Brand & UX",
    "sop",
    "coding_standard",
    "project_memory",
    "feedback_memory",
  ]),
  departmentId: z.string().optional(),
  summary: z.string().max(500).optional(),
  content: z.string().min(1).max(50_000),
  tags: z.array(z.string()).optional(),
});

function mapToDbCategory(
  cat: z.infer<typeof createDocSchema>["category"]
): "sop" | "coding_standard" | "project_memory" | "feedback_memory" {
  if (cat === "coding_standard" || cat === "Coding Standards") return "coding_standard";
  if (cat === "project_memory" || cat === "Project Memory") return "project_memory";
  if (cat === "feedback_memory") return "feedback_memory";
  return "sop";
}

function mapToUiCategory(
  cat: "sop" | "coding_standard" | "project_memory" | "feedback_memory"
): "Coding Standards" | "Architecture" | "Project Memory" | "Runbooks" | "Brand & UX" {
  if (cat === "coding_standard") return "Coding Standards";
  if (cat === "project_memory" || cat === "feedback_memory") return "Project Memory";
  return "Runbooks";
}

export async function GET(request: Request) {
  const session = await requireSession();
  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim();

  if (query) {
    const matches = await retrieveRelevantKnowledge(session.workspaceId, query, 8);
    return NextResponse.json({ query, matches });
  }

  const tenant = withWorkspaceScope(session.workspaceId);
  const docs = await tenant.knowledgeDocs.list();
  return NextResponse.json({
    docs: docs.map((d) => ({
      id: d.id,
      title: d.title,
      category: mapToUiCategory(d.category),
      rawCategory: d.category,
      updatedAt: d.updatedAt.toISOString(),
      sizeKb: Math.max(1, Math.round(d.content.length / 40)),
      author: "Workspace Owner",
      summary: d.content.slice(0, 120),
      content: d.content,
      tags: d.tagsJson,
    })),
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createDocSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid knowledge doc" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const dbCategory = mapToDbCategory(parsed.data.category);
    const created = await tenant.knowledgeDocs.create({
      id: `kb-${crypto.randomBytes(4).toString("hex")}`,
      title: parsed.data.title.trim(),
      category: dbCategory,
      content: parsed.data.content.trim(),
      embeddingJson: computeTextEmbedding(`${parsed.data.title} ${parsed.data.content}`),
      tagsJson: parsed.data.tags ?? [dbCategory],
      editableByOwner: true,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "KNOWLEDGE_DOC_ADDED",
      target: created.title,
      metadata: { docId: created.id, category: dbCategory },
    });

    return NextResponse.json(
      {
        ok: true,
        doc: {
          id: created.id,
          title: created.title,
          category: mapToUiCategory(created.category),
          updatedAt: created.updatedAt.toISOString(),
          sizeKb: Math.max(1, Math.round(created.content.length / 40)),
          author: session.name,
          summary: parsed.data.summary?.trim() || created.content.slice(0, 120),
          content: created.content,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
