import { and, eq } from "drizzle-orm";
import { getMysqlDb } from "./db";
import { aiProviderConnections, type QuotaSnapshotJson, type QuotaWindowJson } from "./schema";
import { decryptCliSessionMetadata } from "./crypto";
import { PROVIDER_KEY, TEXT_PROVIDERS, isConnected, providerFromKey, type ProviderKey, type TextProvider } from "./model-catalog";

/**
 * Live plan-quota readings (5H session window + 7D weekly window) per connected provider.
 *
 *  - Claude subscription (CLI OAuth): Anthropic's OAuth usage endpoint. That endpoint is heavily rate limited for
 *    `claude setup-token` logins, so when it refuses we read the same windows from the `anthropic-ratelimit-unified-*`
 *    headers of a 1-token request on the cheapest model the account has.
 *  - Codex subscription (ChatGPT login): ChatGPT's usage endpoint (the one `codex /status` reads).
 *  - API keys (Claude / Gemini / OpenAI): pay-as-you-go keys have no 5H/7D plan window, so the tracker shows live
 *    workspace telemetry for them instead of an invented percentage.
 *
 * Tokens are only ever sent to the provider that issued them and never leave this module. Snapshots are stored in
 * ai_provider_connections.quota_snapshot_json so page loads never hit the providers.
 */

const TIMEOUT_MS = 10_000;
const MIN_SYNC_INTERVAL_MS = 30_000;
export const QUOTA_STALE_MS = 10 * 60_000;

const lastSync = new Map<string, number>();

function snap(partial: Partial<QuotaSnapshotJson> & Pick<QuotaSnapshotJson, "status" | "source">): QuotaSnapshotJson {
  return {
    planLabel: null,
    fiveHour: null,
    sevenDay: null,
    scoped: [],
    error: null,
    fetchedAt: new Date().toISOString(),
    ...partial,
  };
}

const pctWindow = (w: unknown): QuotaWindowJson | null => {
  const x = w as { utilization?: number | null; resets_at?: string | null } | null;
  return x && typeof x.utilization === "number"
    ? { utilization: Math.round(x.utilization * 10) / 10, resetsAt: x.resets_at ?? null }
    : null;
};

function planFromTier(tier: string | null | undefined, fallback: string | null): string | null {
  if (!tier) return fallback;
  const mult = tier.match(/(\d+)x/i)?.[1];
  const base = /max/i.test(tier) ? "Claude Max" : /pro/i.test(tier) ? "Claude Pro" : /team/i.test(tier) ? "Claude Team" : fallback ?? "Claude";
  return mult ? `${base} ${mult}x` : base;
}

async function claudeFromUsageEndpoint(token: string): Promise<QuotaSnapshotJson | { error: string }> {
  try {
    const r = await fetch("https://api.anthropic.com/api/oauth/usage", {
      headers: { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", "Content-Type": "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) return { error: `usage endpoint HTTP ${r.status}` };
    const d = (await r.json()) as Record<string, unknown>;
    const scoped: QuotaSnapshotJson["scoped"] = [];
    for (const [k, label] of [
      ["seven_day_sonnet", "Sonnet (weekly)"],
      ["seven_day_opus", "Opus (weekly)"],
    ] as const) {
      const w = pctWindow(d[k]);
      if (w) scoped.push({ label, utilization: w.utilization, resetsAt: w.resetsAt });
    }
    const limits = Array.isArray(d.limits) ? (d.limits as { percent?: number; resets_at?: string; scope?: { model?: { display_name?: string } } | null }[]) : [];
    for (const l of limits) {
      const name = l.scope?.model?.display_name;
      if (name && typeof l.percent === "number" && !scoped.some((s) => s.label.startsWith(name))) {
        scoped.push({ label: `${name} (weekly)`, utilization: l.percent, resetsAt: l.resets_at ?? null });
      }
    }
    return snap({
      status: "ok",
      source: "Live from Anthropic",
      fiveHour: pctWindow(d.five_hour) ?? { utilization: 0, resetsAt: null },
      sevenDay: pctWindow(d.seven_day),
      scoped,
    });
  } catch (e) {
    return { error: (e as Error).name === "TimeoutError" ? "usage endpoint timed out" : "usage endpoint unreachable" };
  }
}

async function claudeFromRateLimitHeaders(token: string, probeModel: string): Promise<QuotaSnapshotJson> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "anthropic-beta": "oauth-2025-04-20",
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: probeModel,
      max_tokens: 1,
      system: "You are Claude Code, Anthropic's official CLI for Claude.",
      messages: [{ role: "user", content: "." }],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await r.text().catch(() => "");
  const h = r.headers;
  const win = (claim: string): QuotaWindowJson | null => {
    const u = h.get(`anthropic-ratelimit-unified-${claim}-utilization`);
    if (u === null) return null;
    const reset = Number(h.get(`anthropic-ratelimit-unified-${claim}-reset`));
    return {
      utilization: Math.round(Number(u) * 1000) / 10,
      resetsAt: Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : null,
    };
  };
  const sevenDay = win("7d");
  const fiveHour = win("5h");
  if (!sevenDay && !fiveHour) {
    return snap({
      status: "unavailable",
      source: "Anthropic",
      error: r.ok ? "Anthropic did not return plan-window headers for this login." : `Anthropic returned HTTP ${r.status}.`,
    });
  }
  const scoped: QuotaSnapshotJson["scoped"] = [];
  h.forEach((value, key) => {
    const m = key.match(/^anthropic-ratelimit-unified-7d_([a-z]+)-utilization$/);
    if (m) {
      const reset = Number(h.get(`anthropic-ratelimit-unified-7d_${m[1]}-reset`));
      scoped.push({
        label: `${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} (weekly)`,
        utilization: Math.round(Number(value) * 1000) / 10,
        resetsAt: Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : null,
      });
    }
  });
  return snap({
    status: "ok",
    source: "Live from Anthropic",
    // No 5h header = no 5-hour session open right now (0% used).
    fiveHour: fiveHour ?? { utilization: 0, resetsAt: null },
    sevenDay,
    scoped,
  });
}

async function syncClaudeCli(token: string, planHint: string | null, probeModel: string): Promise<QuotaSnapshotJson> {
  const viaUsage = await claudeFromUsageEndpoint(token);
  if ("status" in viaUsage) return { ...viaUsage, planLabel: planHint };
  try {
    const viaHeaders = await claudeFromRateLimitHeaders(token, probeModel);
    return { ...viaHeaders, planLabel: planHint };
  } catch (e) {
    return snap({ status: "unavailable", source: "Anthropic", planLabel: planHint, error: `Could not reach Anthropic (${viaUsage.error}; ${(e as Error).message}).` });
  }
}

async function syncCodexCli(credFiles: Record<string, string> | undefined, planHint: string | null): Promise<QuotaSnapshotJson> {
  const raw = credFiles?.[".codex/auth.json"];
  if (!raw) return snap({ status: "unavailable", source: "OpenAI", planLabel: planHint, error: "Codex CLI session files are missing. Sign in again." });
  let token: string | undefined;
  let accountId: string | undefined;
  try {
    const j = JSON.parse(raw) as { tokens?: { access_token?: string; account_id?: string } };
    token = j.tokens?.access_token;
    accountId = j.tokens?.account_id;
  } catch {
    // handled below
  }
  if (!token) return snap({ status: "unavailable", source: "OpenAI", planLabel: planHint, error: "Codex CLI session has no ChatGPT access token." });
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "User-Agent": "codex_cli_rs", Accept: "application/json" };
    if (accountId) headers["ChatGPT-Account-Id"] = accountId;
    const r = await fetch("https://chatgpt.com/backend-api/wham/usage", { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) {
      return snap({
        status: "unavailable",
        source: "OpenAI",
        planLabel: planHint,
        error: r.status === 401 ? "ChatGPT login has expired — it refreshes on the next Codex run, or sign in again." : `ChatGPT usage endpoint returned HTTP ${r.status}.`,
      });
    }
    const d = (await r.json()) as {
      plan_type?: string;
      rate_limit?: Record<string, { used_percent?: number; reset_at?: number; reset_after_seconds?: number; limit_window_seconds?: number } | null>;
    };
    const toWin = (w: { used_percent?: number; reset_at?: number; reset_after_seconds?: number } | null | undefined): QuotaWindowJson | null => {
      if (!w || typeof w.used_percent !== "number") return null;
      const resetMs = w.reset_at ? w.reset_at * 1000 : w.reset_after_seconds ? Date.now() + w.reset_after_seconds * 1000 : null;
      return { utilization: Math.round(w.used_percent * 10) / 10, resetsAt: resetMs ? new Date(resetMs).toISOString() : null };
    };
    const windows = Object.values(d.rate_limit ?? {}).filter(Boolean) as { limit_window_seconds?: number; used_percent?: number }[];
    const five = windows.find((w) => (w.limit_window_seconds ?? 0) <= 6 * 3600) ?? d.rate_limit?.primary_window;
    const week = windows.find((w) => (w.limit_window_seconds ?? 0) > 6 * 3600) ?? d.rate_limit?.secondary_window;
    const plan = d.plan_type ? `ChatGPT ${d.plan_type.charAt(0).toUpperCase()}${d.plan_type.slice(1)}` : planHint;
    return snap({
      status: "ok",
      source: "Live from OpenAI",
      planLabel: plan,
      fiveHour: toWin(five as never) ?? { utilization: 0, resetsAt: null },
      sevenDay: toWin(week as never),
    });
  } catch (e) {
    return snap({ status: "unavailable", source: "OpenAI", planLabel: planHint, error: `Could not reach ChatGPT (${(e as Error).message}).` });
  }
}

/** Reads a live quota snapshot for one provider and stores it. */
export async function syncProviderQuota(workspaceId: string, provider: TextProvider, force = false): Promise<QuotaSnapshotJson | null> {
  const db = getMysqlDb()!;
  const rows = await db
    .select()
    .from(aiProviderConnections)
    .where(and(eq(aiProviderConnections.workspaceId, workspaceId), eq(aiProviderConnections.provider, provider)))
    .limit(1);
  const conn = rows[0];
  if (!conn || !isConnected(conn)) return null;

  const key = `${workspaceId}:${provider}`;
  const last = Math.max(lastSync.get(key) ?? 0, conn.lastSyncedAt ? new Date(conn.lastSyncedAt).getTime() : 0);
  if (conn.quotaSnapshotJson && Date.now() - last < (force ? MIN_SYNC_INTERVAL_MS : QUOTA_STALE_MS)) {
    return conn.quotaSnapshotJson;
  }
  lastSync.set(key, Date.now());

  let result: QuotaSnapshotJson;
  if (conn.authMethod === "api_key") {
    result = snap({
      status: "not_supported",
      source: "Live Workspace Telemetry",
      planLabel: provider === "anthropic" ? "Anthropic API (pay-as-you-go)" : provider === "google" ? "Gemini API (pay-as-you-go)" : "OpenAI API (pay-as-you-go)",
      error: null,
    });
  } else {
    let meta: ReturnType<typeof decryptCliSessionMetadata>;
    try {
      meta = decryptCliSessionMetadata(conn.encryptedSecret!, workspaceId);
    } catch {
      result = snap({ status: "unavailable", source: provider, error: "Stored CLI session could not be decrypted. Sign in again." });
      return persist(db, workspaceId, provider, result);
    }
    if (provider === "anthropic") {
      if (!meta.oauth_token) {
        result = snap({ status: "unavailable", source: "Anthropic", error: "Claude CLI session has no OAuth token. Sign in again." });
      } else {
        const fast = (conn.discoveredModelsJson ?? []).find((m) => m.tier === "fast")?.id ?? "claude-haiku-4-5-20251001";
        result = await syncClaudeCli(meta.oauth_token, planFromTier(null, conn.subscriptionPlan), fast);
      }
    } else if (provider === "openai") {
      result = await syncCodexCli(meta.cred_files, conn.subscriptionPlan);
    } else {
      result = snap({ status: "unavailable", source: "Google", error: "Gemini CLI sign-in is discontinued. Connect a Gemini API key." });
    }
  }
  return persist(db, workspaceId, provider, result);
}

async function persist(db: NonNullable<ReturnType<typeof getMysqlDb>>, workspaceId: string, provider: TextProvider, result: QuotaSnapshotJson) {
  await db
    .update(aiProviderConnections)
    .set({ quotaSnapshotJson: result, lastSyncedAt: new Date() })
    .where(and(eq(aiProviderConnections.workspaceId, workspaceId), eq(aiProviderConnections.provider, provider)));
  return result;
}

export async function syncQuotas(workspaceId: string, only: ProviderKey | "all", force: boolean): Promise<Partial<Record<ProviderKey, QuotaSnapshotJson | null>>> {
  const targets = only === "all" ? TEXT_PROVIDERS : [providerFromKey(only)];
  const out: Partial<Record<ProviderKey, QuotaSnapshotJson | null>> = {};
  await Promise.all(
    targets.map(async (p) => {
      out[PROVIDER_KEY[p]] = await syncProviderQuota(workspaceId, p, force).catch((e) =>
        snap({ status: "unavailable", source: p, error: (e as Error).message.slice(0, 200) })
      );
    })
  );
  return out;
}

/** Cached snapshot only (no network) — used by the AI gateway's auto-fallback rule. */
export async function getCachedQuota(workspaceId: string, provider: TextProvider): Promise<QuotaSnapshotJson | null> {
  const db = getMysqlDb();
  if (!db) return null;
  const rows = await db
    .select({ q: aiProviderConnections.quotaSnapshotJson })
    .from(aiProviderConnections)
    .where(and(eq(aiProviderConnections.workspaceId, workspaceId), eq(aiProviderConnections.provider, provider)))
    .limit(1);
  return rows[0]?.q ?? null;
}
