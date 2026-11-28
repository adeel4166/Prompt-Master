import crypto from "crypto";
import { withWorkspaceScope } from "./tenant-db";

const VECTOR_DIM = 64;

/**
 * Deterministic lexical feature-hashing vector (64-dim, signed token hashing, L2-normalised).
 * This is NOT a semantic/neural embedding: it only captures shared vocabulary, which is why retrieval
 * blends it with keyword overlap. It needs no external model or vector DB.
 */
export function computeTextEmbedding(text: string): number[] {
  const vec = new Array<number>(VECTOR_DIM).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % VECTOR_DIM;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }

  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(4)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Strictly tenant-isolated Knowledge Base & Feedback Memory retrieval (keyword + cosine similarity).
 */
export async function retrieveRelevantKnowledge(
  workspaceId: string,
  query: string,
  topK = 4
): Promise<{ id: string; title: string; category: string; snippet: string; score: number }[]> {
  const tenant = withWorkspaceScope(workspaceId);
  const docs = await tenant.knowledgeDocs.list();
  if (docs.length === 0) return [];

  const qVec = computeTextEmbedding(query);
  const qWords = new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length >= 3)
  );

  const scored = docs.map((doc) => {
    const docVec =
      doc.embeddingJson && doc.embeddingJson.length === VECTOR_DIM
        ? doc.embeddingJson
        : computeTextEmbedding(`${doc.title} ${doc.content}`);
    const cos = cosineSimilarity(qVec, docVec);
    const haystack = `${doc.title} ${doc.content} ${doc.tagsJson.join(" ")}`.toLowerCase();
    let keywordHits = 0;
    for (const w of qWords) {
      if (haystack.includes(w)) keywordHits += 1;
    }
    const keywordScore = qWords.size > 0 ? keywordHits / qWords.size : 0;
    const feedbackBonus = doc.category === "feedback_memory" ? 0.12 : 0;
    const score = Number((cos * 0.55 + keywordScore * 0.45 + feedbackBonus).toFixed(4));
    return {
      id: doc.id,
      title: doc.title,
      category: doc.category,
      snippet: doc.content.slice(0, 320),
      score,
    };
  });

  // Only return documents with real lexical overlap; never pad results with unrelated docs.
  const MIN_RELEVANCE = 0.05;
  return scored
    .filter((d) => d.score - (d.category === "feedback_memory" ? 0.12 : 0) >= MIN_RELEVANCE)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Records an owner rejection reason into tenant-scoped `knowledge_docs` (`feedback_memory`)
 * so future tasks automatically inject past lessons into Developer Agent context.
 */
export async function recordRejectionFeedbackMemory(input: {
  workspaceId: string;
  approvalTitle: string;
  rejectionReason: string;
  actor: string;
}): Promise<void> {
  const tenant = withWorkspaceScope(input.workspaceId);
  const content = `Rejected Action: ${input.approvalTitle}\nOwner Rejection Feedback: ${input.rejectionReason}\nRule: Avoid repeating this issue in future PRs.`;
  await tenant.knowledgeDocs.create({
    id: `kb-fb-${crypto.randomBytes(4).toString("hex")}`,
    title: `Feedback Lesson: ${input.approvalTitle.slice(0, 80)}`,
    category: "feedback_memory",
    content,
    embeddingJson: computeTextEmbedding(content),
    tagsJson: ["feedback_memory", "rejection"],
    editableByOwner: true,
  });
}
