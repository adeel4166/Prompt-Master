import crypto from "crypto";
import { execFile } from "child_process";
import fsp from "fs/promises";
import path from "path";
import { and, eq, inArray } from "drizzle-orm";
import { getMysqlDb } from "./db";
import { jarvisAttachments, type JarvisAttachmentRefJson } from "./schema";
import type { ModelImageInput } from "./ai-gateway";

/**
 * Files shared with Jarvis (screenshots, photos, PDFs, text/code, Word documents).
 * Stored per workspace outside the web root with random names; text is extracted once at upload.
 */
const ROOT = process.env.JARVIS_FILES_DIR || "/var/lib/prompt-master/jarvis-files";
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_CHARS = 60_000;

const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const TEXT_EXT = new Set([
  "txt", "md", "csv", "tsv", "json", "xml", "yaml", "yml", "log", "html", "css", "js", "jsx", "ts", "tsx",
  "py", "java", "go", "rs", "php", "rb", "sql", "sh", "env.example", "ini", "toml", "c", "cpp", "h", "cs", "kt", "swift",
]);

function requireDb() {
  const db = getMysqlDb();
  if (!db) throw new Error("Database is not configured.");
  return db;
}

function run(cmd: string, args: string[], maxBuffer = 16 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 30_000, maxBuffer, encoding: "utf8" }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

function sniffKind(buf: Buffer, mime: string, ext: string): { kind: JarvisAttachmentRefJson["kind"]; mimeType: string } | null {
  const head = buf.subarray(0, 12);
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: "image", mimeType: "image/png" };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { kind: "image", mimeType: "image/jpeg" };
  if (head.subarray(0, 4).toString("ascii") === "RIFF" && head.subarray(8, 12).toString("ascii") === "WEBP") return { kind: "image", mimeType: "image/webp" };
  if (head.subarray(0, 4).toString("ascii") === "GIF8") return { kind: "image", mimeType: "image/gif" };
  if (head.subarray(0, 5).toString("ascii") === "%PDF-") return { kind: "pdf", mimeType: "application/pdf" };
  if (head[0] === 0x50 && head[1] === 0x4b && ext === "docx") {
    return { kind: "document", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
  }
  if (TEXT_EXT.has(ext) || mime.startsWith("text/") || mime === "application/json") {
    // Reject binary data disguised as text.
    if (buf.subarray(0, 8192).includes(0)) return null;
    return { kind: "text", mimeType: mime.startsWith("text/") || mime === "application/json" ? mime : "text/plain" };
  }
  return null;
}

async function extractText(kind: JarvisAttachmentRefJson["kind"], filePath: string, buf: Buffer): Promise<string | null> {
  try {
    if (kind === "text") return buf.toString("utf8").slice(0, MAX_TEXT_CHARS);
    if (kind === "pdf") {
      const out = await run("pdftotext", ["-layout", "-enc", "UTF-8", filePath, "-"]);
      return out.replace(/\f/g, "\n").replace(/[ \t]+\n/g, "\n").trim().slice(0, MAX_TEXT_CHARS);
    }
    if (kind === "document") {
      const xml = await run("unzip", ["-p", filePath, "word/document.xml"]);
      return xml
        .replace(/<\/w:p>/g, "\n")
        .replace(/<w:tab\/>/g, "\t")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, MAX_TEXT_CHARS);
    }
  } catch {
    return null;
  }
  return null;
}

export async function saveJarvisAttachment(
  workspaceId: string,
  userId: string,
  file: File
): Promise<JarvisAttachmentRefJson & { extractedChars: number; note?: string }> {
  if (file.size <= 0) throw new Error("The file is empty.");
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error("Files can be at most 20 MB.");
  const name = (file.name || "file").replace(/[\r\n\0]/g, "").slice(0, 200);
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const buf = Buffer.from(await file.arrayBuffer());
  const detected = sniffKind(buf, (file.type || "").toLowerCase(), ext);
  if (!detected) {
    throw new Error("Unsupported file type. Share images (PNG, JPG, WebP, GIF), PDFs, Word (.docx) or text/code files.");
  }

  const id = crypto.randomUUID();
  const dir = path.join(ROOT, workspaceId);
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const storedExt = detected.kind === "image" ? IMAGE_TYPES[detected.mimeType] : detected.kind === "pdf" ? "pdf" : detected.kind === "document" ? "docx" : "txt";
  const storagePath = path.join(dir, `${id}.${storedExt}`);
  await fsp.writeFile(storagePath, buf, { mode: 0o600 });

  const extracted = detected.kind === "image" ? null : await extractText(detected.kind, storagePath, buf);
  let note: string | undefined;
  if (detected.kind === "pdf" && !extracted) note = "No selectable text found in this PDF (it may be scanned). Jarvis can read text PDFs and screenshots.";

  await requireDb().insert(jarvisAttachments).values({
    id,
    workspaceId,
    userId,
    fileName: name,
    mimeType: detected.mimeType,
    kind: detected.kind,
    sizeBytes: buf.length,
    storagePath,
    extractedText: extracted,
  });

  return {
    id,
    name,
    mimeType: detected.mimeType,
    kind: detected.kind,
    sizeBytes: buf.length,
    extractedChars: extracted?.length ?? 0,
    note,
  };
}

export async function getJarvisAttachmentRows(workspaceId: string, userId: string, ids: string[]) {
  if (ids.length === 0) return [];
  return requireDb()
    .select()
    .from(jarvisAttachments)
    .where(
      and(
        eq(jarvisAttachments.workspaceId, workspaceId),
        eq(jarvisAttachments.userId, userId),
        inArray(jarvisAttachments.id, ids.slice(0, 10))
      )
    );
}

export async function readJarvisAttachmentFile(workspaceId: string, userId: string, id: string) {
  const [row] = await getJarvisAttachmentRows(workspaceId, userId, [id]);
  if (!row) return null;
  // Path comes from the DB, but keep it inside the workspace folder regardless.
  const resolved = path.resolve(row.storagePath);
  if (!resolved.startsWith(path.resolve(ROOT, workspaceId) + path.sep)) return null;
  const data = await fsp.readFile(resolved).catch(() => null);
  if (!data) return null;
  return { row, data };
}

/** Downscales large images so they fit provider limits (about 5 MB per image) and stay fast. */
async function prepareImage(data: Buffer, mimeType: string): Promise<ModelImageInput> {
  try {
    if (data.length > 1_500_000 || mimeType === "image/gif") {
      const sharp = (await import("sharp")).default;
      const out = await sharp(data, { animated: false })
        .rotate()
        .resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      return { mediaType: "image/jpeg", base64: out.toString("base64") };
    }
  } catch {
    // fall through to the original bytes
  }
  return { mediaType: mimeType, base64: data.toString("base64") };
}

/**
 * Loads attachments for a model call: documents become text blocks inside the user message,
 * images become real vision inputs.
 */
export async function loadAttachmentsForModel(
  workspaceId: string,
  userId: string,
  ids: string[]
): Promise<{ refs: JarvisAttachmentRefJson[]; textContext: string; images: ModelImageInput[] }> {
  const rows = await getJarvisAttachmentRows(workspaceId, userId, ids);
  const refs: JarvisAttachmentRefJson[] = [];
  const blocks: string[] = [];
  const images: ModelImageInput[] = [];
  for (const row of rows) {
    refs.push({ id: row.id, name: row.fileName, mimeType: row.mimeType, kind: row.kind, sizeBytes: row.sizeBytes });
    if (row.kind === "image") {
      const file = await readJarvisAttachmentFile(workspaceId, userId, row.id);
      if (file) images.push(await prepareImage(file.data, row.mimeType));
      blocks.push(`[Image attached: ${row.fileName} - shown to you as an image]`);
    } else if (row.extractedText) {
      blocks.push(`<attached_file name="${row.fileName.replace(/"/g, "'")}" type="${row.kind}">\n${row.extractedText}\n</attached_file>`);
    } else {
      blocks.push(`[File attached: ${row.fileName} - no readable text could be extracted]`);
    }
  }
  return { refs, textContext: blocks.join("\n\n"), images };
}
