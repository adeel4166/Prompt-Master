import { and, desc, eq, gte } from "drizzle-orm";
import { getMysqlDb } from "./db";
import {
  agents,
  aiProviderConnections,
  departments,
  projects,
  projectTasks,
  sandboxRuns,
  usageLogs,
  workspaces,
  type QuotaSnapshotJson,
  type RoutingRulesJson,
} from "./schema";
import { cacheSavingsUsd, listPriceUsd, modelProviderKey, PRICING_NOTE } from "@/lib/model-pricing";
import { PROVIDER_KEY, PROVIDER_LABEL, TEXT_PROVIDERS, isConnected, type ProviderKey } from "./model-catalog";
import { QUOTA_STALE_MS, syncProviderQuota } from "./usage-quota";

const DAY = 86_400_000;

export type UsageProviderFilter = "all" | ProviderKey;
export type UsageRange = 7 | 14 | 30;

export const DEFAULT_ROUTING_RULES: RoutingRulesJson = {
  autoFallback: { enabled: false, thresholdPct: 85, fallbackModel: null, exemptCritical: true },
  complexityRouting: { enabled: false, simpleModel: null, complexModel: null },
  updatedAt: null,
};

export function normalizeRoutingRules(r: RoutingRulesJson | null | undefined): RoutingRulesJson {
  return {
    autoFallback: { ...DEFAULT_ROUTING_RULES.autoFallback, ...(r?.autoFallback ?? {}) },
    complexityRouting: { ...DEFAULT_ROUTING_RULES.complexityRouting, ...(r?.complexityRouting ?? {}) },
    updatedAt: r?.updatedAt ?? null,
  };
}

export interface LedgerRow {
  id: string;
  timestamp: string;
  agentId: string;
  agentName: string;
  departmentName: string;
  projectName: string | null;
  provider: ProviderKey;
  model: string;
  authMode: "api_key" | "cli_oauth";
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  durationSec: number;
  costUsd: number;
  apiValueUsd: number;
  status: "ok" | "failed";
  routedFrom: string | null;
}

type UsageRow = typeof usageLogs.$inferSelect;

function startOfToday(): number {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime();
}

async function loadBase(workspaceId: string, sinceMs: number) {
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  const [ws, logs, ags, depts, projs, conns, doneTasks, sbx] = await Promise.all([
    db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1),
    db
      .select()
      .from(usageLogs)
      .where(and(eq(usageLogs.workspaceId, workspaceId), gte(usageLogs.createdAt, new Date(sinceMs))))
      .orderBy(desc(usageLogs.createdAt)),
    db.select().from(agents).where(eq(agents.workspaceId, workspaceId)),
    db.select().from(departments).where(eq(departments.workspaceId, workspaceId)),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.workspaceId, workspaceId)),
    db.select().from(aiProviderConnections).where(eq(aiProviderConnections.workspaceId, workspaceId)),
    db
      .select({ id: projectTasks.id, updatedAt: projectTasks.updatedAt })
      .from(projectTasks)
      .where(and(eq(projectTasks.workspaceId, workspaceId), eq(projectTasks.kanbanStage, "done"), gte(projectTasks.updatedAt, new Date(sinceMs)))),
    db
      .select({ status: sandboxRuns.status, startedAt: sandboxRuns.startedAt, destroyedAt: sandboxRuns.destroyedAt, agentId: sandboxRuns.agentId })
      .from(sandboxRuns)
      .where(and(eq(sandboxRuns.workspaceId, workspaceId), gte(sandboxRuns.startedAt, new Date(sinceMs)))),
  ]);
  return { ws: ws[0] ?? null, logs, ags, depts, projs, conns, doneTasks, sbx };
}

function ledgerRow(
  l: UsageRow,
  names: { agent: Map<string, string>; dept: Map<string, string>; project: Map<string, string> }
): LedgerRow {
  return {
    id: l.id,
    timestamp: new Date(l.createdAt).toISOString(),
    agentId: l.agentId,
    agentName: names.agent.get(l.agentId) ?? (l.agentId.startsWith("jarvis") ? "Jarvis" : "Unknown agent"),
    departmentName: names.dept.get(l.departmentId) ?? (l.agentId.startsWith("jarvis") ? "Executive (Jarvis)" : "—"),
    projectName: l.projectId ? names.project.get(l.projectId) ?? null : null,
    provider: modelProviderKey(l.model),
    model: l.model,
    authMode: l.authMethod,
    inputTokens: l.inputTokens,
    outputTokens: l.outputTokens,
    cachedTokens: l.cachedTokens,
    durationSec: Math.round(l.runtimeMs / 100) / 10,
    costUsd: Number(l.costUsd.toFixed(5)),
    apiValueUsd: Number(listPriceUsd(l.model, l.inputTokens, l.outputTokens, l.cachedTokens).toFixed(5)),
    status: (l.status ?? "ok") as "ok" | "failed",
    routedFrom: l.routedFrom ?? null,
  };
}

function bucketTokens(rows: UsageRow[]) {
  let input = 0,
    output = 0,
    cacheReads = 0;
  for (const r of rows) {
    input += r.inputTokens;
    output += r.outputTokens;
    cacheReads += r.cachedTokens;
  }
  return { total: input + output, input, output, cacheReads };
}

export interface UsageQuery {
  provider: UsageProviderFilter;
  range: UsageRange;
  page: number;
  pageSize: number;
  q: string;
  status: "all" | "ok" | "failed";
  authMode: "all" | "api_key" | "cli_oauth";
}

function filterLedger(rows: LedgerRow[], query: Pick<UsageQuery, "q" | "status" | "authMode">): LedgerRow[] {
  const q = query.q.trim().toLowerCase();
  return rows.filter((r) => {
    if (query.status !== "all" && r.status !== query.status) return false;
    if (query.authMode !== "all" && r.authMode !== query.authMode) return false;
    if (!q) return true;
    return [r.agentName, r.projectName ?? "", r.model, r.departmentName, r.provider].some((v) => v.toLowerCase().includes(q));
  });
}

export function parseUsageQuery(url: URL): UsageQuery {
  const p = url.searchParams.get("provider");
  const r = Number(url.searchParams.get("range")?.replace(/d$/, "") ?? "7");
  const st = url.searchParams.get("status");
  const am = url.searchParams.get("authMode");
  return {
    provider: p === "claude" || p === "gemini" || p === "codex" ? p : "all",
    range: r === 14 || r === 30 ? r : 7,
    page: Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1),
    pageSize: Math.max(5, Math.min(100, Number(url.searchParams.get("pageSize") ?? "25") || 25)),
    q: (url.searchParams.get("q") ?? "").slice(0, 120),
    status: st === "ok" || st === "failed" ? st : "all",
    authMode: am === "api_key" || am === "cli_oauth" ? am : "all",
  };
}

/** Full ledger (for CSV export). */
export async function getUsageLedger(workspaceId: string, query: UsageQuery): Promise<LedgerRow[]> {
  const since = Date.now() - query.range * DAY;
  const base = await loadBase(workspaceId, since);
  const names = {
    agent: new Map(base.ags.map((a) => [a.id, a.name])),
    dept: new Map(base.depts.map((d) => [d.id, d.name])),
    project: new Map(base.projs.map((p) => [p.id, p.name])),
  };
  const rows = base.logs
    .filter((l) => query.provider === "all" || modelProviderKey(l.model) === query.provider)
    .map((l) => ledgerRow(l, names));
  return filterLedger(rows, query).slice(0, 20_000);
}

export async function getUsageOverview(workspaceId: string, query: UsageQuery) {
  const now = Date.now();
  const rangeStart = now - query.range * DAY;
  const loadSince = Math.min(rangeStart, now - 7 * DAY);
  const base = await loadBase(workspaceId, loadSince);
  const todayStart = startOfToday();
  const weekStart = now - 7 * DAY;

  const byProvider = (l: UsageRow) => query.provider === "all" || modelProviderKey(l.model) === query.provider;
  const all = base.logs.filter(byProvider);
  const inRange = all.filter((l) => new Date(l.createdAt).getTime() >= rangeStart);
  const today = all.filter((l) => new Date(l.createdAt).getTime() >= todayStart);
  const week = all.filter((l) => new Date(l.createdAt).getTime() >= weekStart);

  const names = {
    agent: new Map(base.ags.map((a) => [a.id, a.name])),
    dept: new Map(base.depts.map((d) => [d.id, d.name])),
    project: new Map(base.projs.map((p) => [p.id, p.name])),
  };

  /* ---------- providers + quota ---------- */
  const providers = await Promise.all(
    TEXT_PROVIDERS.map(async (p) => {
      const conn = base.conns.find((c) => c.provider === p);
      const connected = isConnected(conn);
      const key = PROVIDER_KEY[p];
      let quota: QuotaSnapshotJson | null = conn?.quotaSnapshotJson ?? null;
      const stale = !conn?.lastSyncedAt || now - new Date(conn.lastSyncedAt).getTime() > QUOTA_STALE_MS;
      if (connected && stale && (query.provider === "all" || query.provider === key)) {
        quota = await Promise.race([
          syncProviderQuota(workspaceId, p).catch(() => quota),
          new Promise<QuotaSnapshotJson | null>((r) => setTimeout(() => r(quota), 8000)),
        ]);
      }
      const provLogs = base.logs.filter((l) => modelProviderKey(l.model) === key);
      const fiveHourStart = now - 5 * 3_600_000;
      const fiveH = bucketTokens(provLogs.filter((l) => new Date(l.createdAt).getTime() >= fiveHourStart));
      const sevenD = bucketTokens(provLogs.filter((l) => new Date(l.createdAt).getTime() >= weekStart));
      return {
        provider: key,
        label: PROVIDER_LABEL[key],
        connected,
        authMode: connected && conn ? conn.authMethod : null,
        planLabel: quota?.planLabel ?? conn?.subscriptionPlan ?? null,
        quota: connected ? quota : null,
        lastSyncedAt: conn?.lastSyncedAt ? new Date(conn.lastSyncedAt).toISOString() : null,
        telemetry: {
          tokens5h: fiveH.total,
          runs5h: provLogs.filter((l) => new Date(l.createdAt).getTime() >= fiveHourStart).length,
          tokens7d: sevenD.total,
          runs7d: provLogs.filter((l) => new Date(l.createdAt).getTime() >= weekStart).length,
        },
      };
    })
  );

  /* ---------- internal agent usage ---------- */
  const okFail = (rows: UsageRow[]) => ({
    total: rows.length,
    ok: rows.filter((r) => (r.status ?? "ok") === "ok").length,
    failed: rows.filter((r) => r.status === "failed").length,
  });
  const runtimeMs = (rows: UsageRow[]) => rows.reduce((s, r) => s + r.runtimeMs, 0);
  const agentIds = new Set([...week.map((l) => l.agentId)]);
  const perAgent = [...agentIds]
    .map((id) => {
      const w = week.filter((l) => l.agentId === id);
      return {
        agentId: id,
        name: names.agent.get(id) ?? (id.startsWith("jarvis") ? "Jarvis" : "Unknown agent"),
        runsToday: today.filter((l) => l.agentId === id).length,
        runs7d: w.length,
        runtime7dMs: runtimeMs(w),
        tokens7d: bucketTokens(w).total,
      };
    })
    .sort((a, b) => b.runs7d - a.runs7d || b.runtime7dMs - a.runtime7dMs);

  const sandbox7d = base.sbx.filter((s) => new Date(s.startedAt).getTime() >= weekStart);
  const internal = {
    runsToday: okFail(today),
    runs7d: { ...okFail(week), runtimeMs: runtimeMs(week) },
    tokensToday: bucketTokens(today),
    tokens7d: bucketTokens(week),
    sandboxRuns7d: {
      total: sandbox7d.length,
      completed: sandbox7d.filter((s) => s.status === "completed").length,
      failed: sandbox7d.filter((s) => s.status === "failed").length,
    },
    perAgent,
  };

  /* ---------- FinOps KPIs (selected range) ---------- */
  const rangeTokens = bucketTokens(inRange);
  const apiRows = inRange.filter((l) => l.authMethod === "api_key");
  const cliRows = inRange.filter((l) => l.authMethod === "cli_oauth");
  const byokSpend = apiRows.reduce((s, l) => s + l.costUsd, 0);
  const cliSavings = cliRows.reduce((s, l) => s + listPriceUsd(l.model, l.inputTokens, l.outputTokens, l.cachedTokens), 0);
  const cacheSavings = apiRows.reduce((s, l) => s + cacheSavingsUsd(l.model, l.cachedTokens), 0);
  const cacheBase = rangeTokens.input + rangeTokens.cacheReads;
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const mtdSpend = base.logs
    .filter((l) => l.authMethod === "api_key" && new Date(l.createdAt).getTime() >= monthStart.getTime())
    .reduce((s, l) => s + l.costUsd, 0);
  const firstLog = inRange.length ? new Date(inRange[inRange.length - 1].createdAt).getTime() : now;
  const observedDays = Math.max(1, Math.min(query.range, Math.ceil((now - firstLog) / DAY)));
  const doneTasks = base.doneTasks.filter((t) => new Date(t.updatedAt).getTime() >= rangeStart).length;
  const taskRows = inRange.filter((l) => l.taskId);
  const perTaskBasis = taskRows.length ? taskRows : inRange;
  const kpis = {
    totalTokens: rangeTokens.total,
    inputTokens: rangeTokens.input,
    outputTokens: rangeTokens.output,
    cachedTokens: rangeTokens.cacheReads,
    cacheHitPct: cacheBase > 0 ? Math.round((rangeTokens.cacheReads / cacheBase) * 1000) / 10 : null,
    cacheSavingsUsd: Number(cacheSavings.toFixed(4)),
    byokSpendUsd: Number(byokSpend.toFixed(4)),
    mtdSpendUsd: Number(mtdSpend.toFixed(4)),
    projected30dUsd: Number(((byokSpend / observedDays) * 30).toFixed(4)),
    monthlyBudgetUsd: base.ws?.monthlyBudgetUsd ?? null,
    cliSavingsUsd: Number(cliSavings.toFixed(4)),
    cliRuns: cliRows.length,
    apiRuns: apiRows.length,
    completedTasks: doneTasks,
    avgTokensPerTask: doneTasks > 0 ? Math.round(bucketTokens(perTaskBasis).total / doneTasks) : null,
    avgCostPerTaskUsd:
      doneTasks > 0
        ? Number((perTaskBasis.reduce((s, l) => s + (l.authMethod === "api_key" ? l.costUsd : listPriceUsd(l.model, l.inputTokens, l.outputTokens, l.cachedTokens)), 0) / doneTasks).toFixed(4))
        : null,
    avgTokensPerRun: inRange.length ? Math.round(rangeTokens.total / inRange.length) : null,
    pricingNote: PRICING_NOTE,
  };

  /* ---------- charts ---------- */
  const daily: { date: string; input: number; output: number; cached: number; costUsd: number; apiValueUsd: number }[] = [];
  for (let i = query.range - 1; i >= 0; i--) {
    const d = new Date(now - i * DAY).toISOString().slice(0, 10);
    daily.push({ date: d, input: 0, output: 0, cached: 0, costUsd: 0, apiValueUsd: 0 });
  }
  const dayIdx = new Map(daily.map((d, i) => [d.date, i]));
  for (const l of inRange) {
    const i = dayIdx.get(new Date(l.createdAt).toISOString().slice(0, 10));
    if (i === undefined) continue;
    daily[i].input += l.inputTokens;
    daily[i].output += l.outputTokens;
    daily[i].cached += l.cachedTokens;
    daily[i].costUsd += l.costUsd;
    daily[i].apiValueUsd += listPriceUsd(l.model, l.inputTokens, l.outputTokens, l.cachedTokens);
  }
  for (const d of daily) {
    d.costUsd = Number(d.costUsd.toFixed(4));
    d.apiValueUsd = Number(d.apiValueUsd.toFixed(4));
  }
  const deptMap = new Map<string, { name: string; tokens: number; costUsd: number; runs: number }>();
  for (const l of inRange) {
    const name = names.dept.get(l.departmentId) ?? (l.agentId.startsWith("jarvis") ? "Executive (Jarvis)" : "Other");
    const e = deptMap.get(name) ?? { name, tokens: 0, costUsd: 0, runs: 0 };
    e.tokens += l.inputTokens + l.outputTokens;
    e.costUsd += l.costUsd;
    e.runs += 1;
    deptMap.set(name, e);
  }
  const modelMap = new Map<string, { model: string; provider: ProviderKey; tokens: number; runs: number; costUsd: number }>();
  for (const l of inRange) {
    const e = modelMap.get(l.model) ?? { model: l.model, provider: modelProviderKey(l.model), tokens: 0, runs: 0, costUsd: 0 };
    e.tokens += l.inputTokens + l.outputTokens;
    e.runs += 1;
    e.costUsd += l.costUsd;
    modelMap.set(l.model, e);
  }

  /* ---------- guardrails ---------- */
  const todayAll = base.logs.filter((l) => new Date(l.createdAt).getTime() >= todayStart);
  const sumTok = (rows: UsageRow[]) => rows.reduce((s, r) => s + r.inputTokens + r.outputTokens, 0);
  const guardrails = {
    company: {
      monthlyBudgetUsd: base.ws?.monthlyBudgetUsd ?? 0,
      mtdSpendUsd: Number(mtdSpend.toFixed(4)),
      dailyTokenLimit: base.ws?.dailyTokenLimit ?? 0,
      tokensToday: sumTok(todayAll),
    },
    departments: base.depts.map((d) => ({
      id: d.id,
      name: d.name,
      dailyTokenLimit: d.dailyTokenLimit,
      tokensToday: sumTok(todayAll.filter((l) => l.departmentId === d.id)),
    })),
    agents: base.ags.map((a) => ({
      id: a.id,
      name: a.name,
      model: a.model,
      dailyTokenLimit: a.dailyTokenLimit,
      tokensToday: sumTok(todayAll.filter((l) => l.agentId === a.id)),
    })),
    thresholds: { warnPct: 75, throttlePct: 90, pausePct: 100 },
  };

  /* ---------- ledger ---------- */
  const ledgerAll = filterLedger(
    inRange.map((l) => ledgerRow(l, names)),
    query
  );
  const pageSize = Math.min(100, Math.max(5, query.pageSize));
  const page = Math.max(1, query.page);

  return {
    generatedAt: new Date().toISOString(),
    provider: query.provider,
    range: query.range,
    providers,
    internal,
    kpis,
    charts: {
      daily,
      byDepartment: [...deptMap.values()].sort((a, b) => b.tokens - a.tokens).map((d) => ({ ...d, costUsd: Number(d.costUsd.toFixed(4)) })),
      modelMix: [...modelMap.values()].sort((a, b) => b.tokens - a.tokens).map((m) => ({ ...m, costUsd: Number(m.costUsd.toFixed(4)) })),
    },
    guardrails,
    routingRules: normalizeRoutingRules(base.ws?.routingRulesJson),
    ledger: {
      rows: ledgerAll.slice((page - 1) * pageSize, page * pageSize),
      total: ledgerAll.length,
      page,
      pageSize,
    },
  };
}

export type UsageOverview = Awaited<ReturnType<typeof getUsageOverview>>;
