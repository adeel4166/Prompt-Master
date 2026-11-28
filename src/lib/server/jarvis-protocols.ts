import crypto from "crypto";
import { and, asc, eq } from "drizzle-orm";
import { getMysqlDb } from "./db";
import { jarvisProtocols } from "./schema";
import { DEFAULT_PROTOCOLS, MAX_PROTOCOLS, PROTOCOL_ICONS, type JarvisProtocol, type ProtocolIcon } from "@/lib/jarvis-protocols";

const toIcon = (v: string): ProtocolIcon => ((PROTOCOL_ICONS as readonly string[]).includes(v) ? (v as ProtocolIcon) : "zap");

function scope(workspaceId: string, userId: string) {
  return and(eq(jarvisProtocols.workspaceId, workspaceId), eq(jarvisProtocols.userId, userId));
}

async function insertDefaults(workspaceId: string, userId: string) {
  const d = getMysqlDb();
  if (!d) return;
  await d.insert(jarvisProtocols).values(
    DEFAULT_PROTOCOLS.map((p, i) => ({ id: crypto.randomUUID(), workspaceId, userId, ...p, sortOrder: i }))
  );
}

/** Lists the user's protocols. The first visit gets the default set, which the user can then edit freely. */
export async function listJarvisProtocols(workspaceId: string, userId: string): Promise<JarvisProtocol[]> {
  const d = getMysqlDb();
  if (!d) return DEFAULT_PROTOCOLS.map((p, i) => ({ ...p, id: `default-${i}`, sortOrder: i }));
  let rows = await d.select().from(jarvisProtocols).where(scope(workspaceId, userId)).orderBy(asc(jarvisProtocols.sortOrder), asc(jarvisProtocols.createdAt));
  if (rows.length === 0) {
    // First use: seed the defaults. If the user later deletes every protocol, a hidden marker row
    // (EMPTY_MARKER) keeps the list empty instead of re-seeding.
    await insertDefaults(workspaceId, userId);
    rows = await d.select().from(jarvisProtocols).where(scope(workspaceId, userId)).orderBy(asc(jarvisProtocols.sortOrder), asc(jarvisProtocols.createdAt));
  }
  return rows
    .filter((r) => r.label !== EMPTY_MARKER)
    .map((r) => ({ id: r.id, label: r.label, command: r.command, icon: toIcon(r.icon), pinned: r.pinned, sortOrder: r.sortOrder }));
}

/** A hidden row that records "this user deliberately removed every protocol" so defaults don't come back. */
const EMPTY_MARKER = "__empty__";

export interface ProtocolInput {
  label: string;
  command: string;
  icon: string;
  pinned: boolean;
}

export async function createJarvisProtocol(workspaceId: string, userId: string, input: ProtocolInput) {
  const d = getMysqlDb();
  if (!d) throw new Error("Database unavailable");
  const existing = await listJarvisProtocols(workspaceId, userId);
  if (existing.length >= MAX_PROTOCOLS) throw new Error(`You can keep up to ${MAX_PROTOCOLS} protocols.`);
  const sortOrder = existing.reduce((m, p) => Math.max(m, p.sortOrder), -1) + 1;
  await d.insert(jarvisProtocols).values({
    id: crypto.randomUUID(),
    workspaceId,
    userId,
    label: input.label,
    command: input.command,
    icon: toIcon(input.icon),
    pinned: input.pinned,
    sortOrder,
  });
  await d.delete(jarvisProtocols).where(and(scope(workspaceId, userId), eq(jarvisProtocols.label, EMPTY_MARKER)));
}

export async function updateJarvisProtocol(workspaceId: string, userId: string, id: string, input: Partial<ProtocolInput>) {
  const d = getMysqlDb();
  if (!d) throw new Error("Database unavailable");
  const patch: Partial<typeof jarvisProtocols.$inferInsert> = {};
  if (input.label !== undefined) patch.label = input.label;
  if (input.command !== undefined) patch.command = input.command;
  if (input.icon !== undefined) patch.icon = toIcon(input.icon);
  if (input.pinned !== undefined) patch.pinned = input.pinned;
  if (Object.keys(patch).length === 0) return;
  await d.update(jarvisProtocols).set(patch).where(and(scope(workspaceId, userId), eq(jarvisProtocols.id, id)));
}

export async function reorderJarvisProtocols(workspaceId: string, userId: string, orderedIds: string[]) {
  const d = getMysqlDb();
  if (!d) throw new Error("Database unavailable");
  for (let i = 0; i < orderedIds.length; i++) {
    await d.update(jarvisProtocols).set({ sortOrder: i }).where(and(scope(workspaceId, userId), eq(jarvisProtocols.id, orderedIds[i])));
  }
}

export async function deleteJarvisProtocol(workspaceId: string, userId: string, id: string) {
  const d = getMysqlDb();
  if (!d) throw new Error("Database unavailable");
  await d.delete(jarvisProtocols).where(and(scope(workspaceId, userId), eq(jarvisProtocols.id, id)));
  const left = await d.select({ id: jarvisProtocols.id }).from(jarvisProtocols).where(scope(workspaceId, userId)).limit(1);
  if (left.length === 0) {
    await d.insert(jarvisProtocols).values({ id: crypto.randomUUID(), workspaceId, userId, label: EMPTY_MARKER, command: "", sortOrder: 9999 });
  }
}

export async function resetJarvisProtocols(workspaceId: string, userId: string) {
  const d = getMysqlDb();
  if (!d) throw new Error("Database unavailable");
  await d.delete(jarvisProtocols).where(scope(workspaceId, userId));
  await insertDefaults(workspaceId, userId);
}
