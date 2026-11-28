import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { getMysqlDb } from "./db";
import { aiProviderConnections, type DiscoveredModelJson } from "./schema";
import { decryptCliSessionMetadata, decryptSecret } from "./crypto";
import { CLI_DISCONTINUED } from "./cli-sessions";
import { withWorkspaceScope, type MemoryProviderRow } from "./tenant-db";

const execFileAsync = promisify(execFile);
const FETCH_TIMEOUT_MS = 10_000;

export type TextProvider = "anthropic" | "google" | "openai";
export type ProviderKey = DiscoveredModelJson["provider"];
export const TEXT_PROVIDERS: TextProvider[] = ["anthropic", "google", "openai"];
export const PROVIDER_KEY: Record<TextProvider, ProviderKey> = { anthropic: "claude", google: "gemini", openai: "codex" };
export const PROVIDER_LABEL: Record<ProviderKey, string> = {
  claude: "Anthropic (Claude)",
  gemini: "Google (Gemini)",
  codex: "OpenAI (Codex)",
};

export function providerFromKey(key: ProviderKey): TextProvider {
  return key === "claude" ? "anthropic" : key === "gemini" ? "google" : "openai";
}

export function isConnected(row: MemoryProviderRow | null | undefined): boolean {
  if (!row || !row.encryptedSecret || row.cliSessionStatus === "disconnected") return false;
  const discontinued = row.authMethod === "cli_oauth" && (CLI_DISCONTINUED as Record<string, string | undefined>)[row.provider];
  return !discontinued;
}

/* ------------------------------------------------------------------------------------------------
 * Normalisation
 * ---------------------------------------------------------------------------------------------- */

function claudeTier(id: string): DiscoveredModelJson["tier"] {
  if (/opus|fable/.test(id)) return "flagship";
  if (/haiku/.test(id)) return "fast";
  return "balanced";
}

function geminiTier(id: string): DiscoveredModelJson["tier"] {
  if (/flash-lite|nano|gemma/.test(id)) return "fast";
  if (/flash/.test(id)) return "balanced";
  return "flagship";
}

function openaiTier(id: string, description = ""): DiscoveredModelJson["tier"] {
  const d = description.toLowerCase();
  if (/most capable|frontier/.test(d) || /astra|-pro\b|-max\b|^o\d-pro/.test(id)) return "flagship";
  if (/fast and affordable|simpler tasks|easier tasks/.test(d) || /mini|nano|luna/.test(id)) return "fast";
  return "balanced";
}

function prettyId(id: string): string {
  return id
    .replace(/-\d{8}$/, "")
    .split("-")
    .map((p) => (/^\d/.test(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(" ")
    .replace(/^Gpt/, "GPT")
    .replace(/(\d) (\d)/g, "$1.$2");
}

const TIER_ORDER = { flagship: 0, balanced: 1, fast: 2 } as const;

function sortModels(list: DiscoveredModelJson[]): DiscoveredModelJson[] {
  return list.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier]);
}

/* ------------------------------------------------------------------------------------------------
 * Providers
 * ---------------------------------------------------------------------------------------------- */

async function getJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200).replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted]");
    throw new Error(`HTTP ${res.status}${body ? `: ${body}` : ""}`);
  }
  return res.json();
}

async function discoverClaude(headers: Record<string, string>, authMode: DiscoveredModelJson["authMode"]): Promise<DiscoveredModelJson[]> {
  const out: DiscoveredModelJson[] = [];
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const url = `https://api.anthropic.com/v1/models?limit=100${after ? `&after_id=${encodeURIComponent(after)}` : ""}`;
    const j = (await getJson(url, headers)) as {
      data?: { id: string; display_name?: string; max_input_tokens?: number }[];
      has_more?: boolean;
      last_id?: string;
    };
    for (const m of j.data ?? []) {
      out.push({
        id: m.id,
        displayName: m.display_name || prettyId(m.id),
        provider: "claude",
        authMode,
        contextWindow: typeof m.max_input_tokens === "number" ? m.max_input_tokens : null,
        tier: claudeTier(m.id),
        source: authMode === "cli_oauth" ? "cli_subscription" : "live_api",
      });
    }
    if (!j.has_more || !j.last_id) break;
    after = j.last_id;
  }
  return out;
}

async function discoverGemini(apiKey: string): Promise<DiscoveredModelJson[]> {
  const out: DiscoveredModelJson[] = [];
  let pageToken = "";
  for (let page = 0; page < 5; page++) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const j = (await getJson(url, { "x-goog-api-key": apiKey })) as {
      models?: {
        name: string;
        displayName?: string;
        description?: string;
        inputTokenLimit?: number;
        supportedGenerationMethods?: string[];
      }[];
      nextPageToken?: string;
    };
    for (const m of j.models ?? []) {
      const id = m.name.replace(/^models\//, "");
      if (!m.supportedGenerationMethods?.includes("generateContent")) continue;
      if (!/^gemini-/.test(id) || /embedding|aqa|tts|image|live|robotics|computer-use/.test(id)) continue;
      out.push({
        id,
        displayName: m.displayName || prettyId(id),
        provider: "gemini",
        authMode: "api_key",
        contextWindow: m.inputTokenLimit ?? null,
        tier: geminiTier(id),
        source: "live_api",
        description: m.description?.slice(0, 140),
      });
    }
    if (!j.nextPageToken) break;
    pageToken = j.nextPageToken;
  }
  return out;
}

const OPENAI_EXCLUDE = /audio|realtime|tts|transcribe|whisper|dall-e|image|embedding|moderation|search|instruct|babbage|davinci|similarity|computer-use|-\d{4}-\d{2}-\d{2}$/;

async function discoverOpenAI(apiKey: string): Promise<DiscoveredModelJson[]> {
  const j = (await getJson("https://api.openai.com/v1/models", { Authorization: `Bearer ${apiKey}` })) as {
    data?: { id: string }[];
  };
  return (j.data ?? [])
    .map((m) => m.id)
    .filter((id) => (/^(gpt-|o\d|codex|chatgpt)/.test(id)) && !OPENAI_EXCLUDE.test(id))
    .map((id) => ({
      id,
      displayName: prettyId(id),
      provider: "codex" as const,
      authMode: "api_key" as const,
      contextWindow: null,
      tier: openaiTier(id),
      source: "live_api" as const,
    }));
}

/* Codex CLI (ChatGPT subscription): ChatGPT logins cannot call /v1/models, so we read the model catalog that the
 * installed Codex CLI itself ships with (and its refreshed models_cache.json when the workspace has one). */

interface CodexCatalogEntry {
  slug: string;
  display_name?: string;
  visibility?: string;
  context_window?: number;
  priority?: number;
  description?: string;
}

let codexBinaryCatalog: { at: number; models: CodexCatalogEntry[] } | null = null;

function extractCatalog(text: string): CodexCatalogEntry[] {
  const start = text.indexOf('{\n  "models": [');
  if (start < 0) return [];
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        const j = JSON.parse(text.slice(start, i + 1)) as { models?: CodexCatalogEntry[] };
        return j.models ?? [];
      } catch {
        return [];
      }
    }
  }
  return [];
}

async function codexCatalogFromBinary(): Promise<CodexCatalogEntry[]> {
  if (codexBinaryCatalog && Date.now() - codexBinaryCatalog.at < 6 * 3_600_000) return codexBinaryCatalog.models;
  let models: CodexCatalogEntry[] = [];
  try {
    const { stdout } = await execFileAsync("which", ["codex"], { timeout: 3000 });
    const shim = fs.realpathSync(stdout.trim());
    const root = path.resolve(path.dirname(shim), "..");
    const candidates: string[] = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 7) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, depth + 1);
        else if (e.name === "codex" && p.includes(`${path.sep}bin${path.sep}`) && fs.statSync(p).size > 5_000_000) candidates.push(p);
      }
    };
    walk(root, 0);
    for (const bin of candidates) {
      models = extractCatalog(fs.readFileSync(bin).toString("latin1"));
      if (models.length) break;
    }
  } catch {
    models = [];
  }
  codexBinaryCatalog = { at: Date.now(), models };
  return models;
}

function codexCatalogFromCache(credFiles: Record<string, string> | undefined, workspaceId: string): CodexCatalogEntry[] {
  // The CLI refreshes ~/.codex/models_cache.json against the account's real entitlements after each run.
  try {
    const home = path.join(process.env.CLI_SESSIONS_DIR || "/var/lib/prompt-master/cli-sessions", workspaceId, "openai");
    const p = path.join(home, ".codex", "models_cache.json");
    if (fs.existsSync(p)) {
      const j = JSON.parse(fs.readFileSync(p, "utf8")) as { models?: CodexCatalogEntry[] };
      if (j.models?.length) return j.models;
    }
  } catch {
    // fall through
  }
  void credFiles;
  return [];
}

async function discoverCodexCli(workspaceId: string, credFiles?: Record<string, string>): Promise<DiscoveredModelJson[]> {
  const entries = codexCatalogFromCache(credFiles, workspaceId);
  const list = entries.length ? entries : await codexCatalogFromBinary();
  return list
    .filter((m) => m.slug && m.visibility !== "hide")
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
    .map((m) => ({
      id: m.slug,
      displayName: m.display_name || prettyId(m.slug),
      provider: "codex" as const,
      authMode: "cli_oauth" as const,
      contextWindow: m.context_window ?? null,
      tier: openaiTier(m.slug, m.description),
      source: "cli_subscription" as const,
      description: m.description?.slice(0, 140),
    }));
}

/* ------------------------------------------------------------------------------------------------
 * Sync + read
 * ---------------------------------------------------------------------------------------------- */

export type ModelSyncResult =
  | { provider: ProviderKey; ok: true; count: number; syncedAt: string }
  | { provider: ProviderKey; ok: false; error: string };

/** Fetches the models a connected provider really exposes to this workspace and stores them on the connection row. */
export async function syncProviderModels(workspaceId: string, provider: TextProvider): Promise<ModelSyncResult> {
  const key = PROVIDER_KEY[provider];
  const tenant = withWorkspaceScope(workspaceId);
  const conn = await tenant.providers.getByProvider(provider);
  if (!isConnected(conn) || !conn?.encryptedSecret) {
    return { provider: key, ok: false, error: `${PROVIDER_LABEL[key]} is not connected.` };
  }
  let models: DiscoveredModelJson[] = [];
  try {
    if (conn.authMethod === "api_key") {
      const apiKey = decryptSecret(conn.encryptedSecret, workspaceId);
      if (provider === "anthropic") models = await discoverClaude({ "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, "api_key");
      else if (provider === "google") models = await discoverGemini(apiKey);
      else models = await discoverOpenAI(apiKey);
    } else {
      const meta = decryptCliSessionMetadata(conn.encryptedSecret, workspaceId);
      if (provider === "anthropic") {
        if (!meta.oauth_token) throw new Error("Claude CLI session has no OAuth token. Sign in again.");
        models = await discoverClaude(
          { Authorization: `Bearer ${meta.oauth_token}`, "anthropic-beta": "oauth-2025-04-20", "anthropic-version": "2023-06-01" },
          "cli_oauth"
        );
      } else if (provider === "openai") {
        models = await discoverCodexCli(workspaceId, meta.cred_files);
      } else {
        throw new Error("Gemini CLI sign-in is discontinued. Connect a Gemini API key instead.");
      }
    }
  } catch (err) {
    return { provider: key, ok: false, error: `${PROVIDER_LABEL[key]}: ${(err as Error).message}`.slice(0, 300) };
  }
  if (!models.length) return { provider: key, ok: false, error: `${PROVIDER_LABEL[key]} returned no usable chat models.` };

  const db = getMysqlDb();
  const syncedAt = new Date();
  await db!
    .update(aiProviderConnections)
    .set({ discoveredModelsJson: sortModels(models), modelsSyncedAt: syncedAt })
    .where(and(eq(aiProviderConnections.workspaceId, workspaceId), eq(aiProviderConnections.provider, provider)));
  return { provider: key, ok: true, count: models.length, syncedAt: syncedAt.toISOString() };
}

export async function syncAllProviderModels(workspaceId: string, only?: ProviderKey): Promise<ModelSyncResult[]> {
  const tenant = withWorkspaceScope(workspaceId);
  const rows = await tenant.providers.list();
  const targets = TEXT_PROVIDERS.filter(
    (p) => (!only || PROVIDER_KEY[p] === only) && isConnected(rows.find((r) => r.provider === p))
  );
  return Promise.all(targets.map((p) => syncProviderModels(workspaceId, p)));
}

/** Fire-and-forget hook for connect/test flows. Never throws. */
export function syncProviderModelsInBackground(workspaceId: string, provider: string): void {
  if (!TEXT_PROVIDERS.includes(provider as TextProvider)) return;
  void syncProviderModels(workspaceId, provider as TextProvider).catch(() => {});
}

export interface ProviderModelGroup {
  provider: ProviderKey;
  label: string;
  connected: boolean;
  authMode: "cli_oauth" | "api_key" | null;
  modelsSyncedAt: string | null;
  models: DiscoveredModelJson[];
}

export interface WorkspaceModelCatalog {
  groups: ProviderModelGroup[];
  anyConnected: boolean;
  emptyState: { message: string; href: string } | null;
}

/** Live discovered models for connected providers only. Syncs once on first read if a connected provider has none. */
export async function getWorkspaceModels(workspaceId: string): Promise<WorkspaceModelCatalog> {
  const db = getMysqlDb()!;
  const read = () => db.select().from(aiProviderConnections).where(eq(aiProviderConnections.workspaceId, workspaceId));
  let rows = await read();
  const needsSync = TEXT_PROVIDERS.filter((p) => {
    const r = rows.find((x) => x.provider === p);
    return r && isConnected(r) && !(r.discoveredModelsJson?.length);
  });
  if (needsSync.length) {
    await Promise.all(needsSync.map((p) => syncProviderModels(workspaceId, p).catch(() => null)));
    rows = await read();
  }
  const groups: ProviderModelGroup[] = TEXT_PROVIDERS.map((p) => {
    const r = rows.find((x) => x.provider === p);
    const connected = isConnected(r);
    const key = PROVIDER_KEY[p];
    return {
      provider: key,
      label: PROVIDER_LABEL[key],
      connected,
      authMode: connected && r ? r.authMethod : null,
      modelsSyncedAt: r?.modelsSyncedAt ? new Date(r.modelsSyncedAt).toISOString() : null,
      models: connected ? (r?.discoveredModelsJson ?? []).filter((m) => m.authMode === r!.authMethod) : [],
    };
  });
  const anyConnected = groups.some((g) => g.connected);
  return {
    groups,
    anyConnected,
    emptyState: anyConnected
      ? null
      : { message: "No AI provider is connected yet. Connect Claude, Gemini or Codex to choose a model.", href: "/app/settings?tab=security" },
  };
}

/** True when the model is in the workspace's live catalog for a connected provider. */
export async function isModelAvailable(workspaceId: string, model: string): Promise<boolean> {
  const cat = await getWorkspaceModels(workspaceId);
  return cat.groups.some((g) => g.models.some((m) => m.id === model));
}
