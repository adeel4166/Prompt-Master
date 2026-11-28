"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from "recharts";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Cpu,
  DollarSign,
  Download,
  Gauge,
  Loader2,
  PiggyBank,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
  Target,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { apiRequest } from "@/lib/api-client";
import { Badge, Button, Card, Input, Progress, Select, Skeleton, Switch } from "@/components/ui/primitives";
import { ChartFrame } from "@/components/ui/chart-frame";
import { ModelPicker, ModelTag } from "@/components/ui/model-picker";
import { cn, formatCurrency, formatTokens } from "@/lib/utils";
import type { UsageOverview } from "@/lib/server/usage-analytics";

type ProviderTab = "all" | "claude" | "gemini" | "codex";
type Range = 7 | 14 | 30;
type ProviderInfo = UsageOverview["providers"][number];
type RoutingRules = UsageOverview["routingRules"];

const PROVIDER_TABS: { id: ProviderTab; label: string }[] = [
  { id: "all", label: "All Providers" },
  { id: "claude", label: "Claude" },
  { id: "gemini", label: "Gemini" },
  { id: "codex", label: "Codex / OpenAI" },
];

const PROVIDER_COLOR: Record<Exclude<ProviderTab, "all">, string> = {
  claude: "#f97316",
  gemini: "#0ea5e9",
  codex: "#10b981",
};

const SERIES = { input: "#6366f1", output: "#f59e0b", cached: "#14b8a6", cost: "#e11d48" };
const MIX_COLORS = ["#6366f1", "#f97316", "#10b981", "#0ea5e9", "#a855f7", "#eab308", "#ec4899", "#64748b"];
const CONNECT_HREF = "/app/settings?tab=security";

/* ------------------------------------------------------------------------------------------------
 * Formatting helpers
 * ---------------------------------------------------------------------------------------------- */

function durationShort(ms: number): string {
  if (ms <= 0) return "0m";
  const totalMin = Math.round(ms / 60_000);
  if (totalMin < 1) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d) return `${d}d ${h}h ${m}m`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

function resetLabel(iso: string | null, now: number): { at: string; countdown: string } | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  const at = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(t));
  return { at, countdown: t > now ? `in ${durationShort(t - now)}` : "resetting now" };
}

function barTone(pct: number): string {
  if (pct >= 90) return "bg-rose-500";
  if (pct >= 75) return "bg-amber-500";
  return "bg-emerald-500";
}

function timeAgo(iso: string | null, now: number): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function pctText(n: number): string {
  return n.toFixed(n % 1 ? 1 : 0);
}

function liveBadge(p: ProviderInfo): { text: string; tone: "live" | "telemetry" | "warn" } {
  const q = p.quota;
  if (!q) return { text: "● Live Workspace Telemetry", tone: "telemetry" };
  if (q.status === "ok") return { text: `● ${q.source}`, tone: "live" };
  if (q.status === "not_supported") return { text: "● Live Workspace Telemetry", tone: "telemetry" };
  return { text: "Quota unavailable", tone: "warn" };
}

const tooltipStyle = {
  backgroundColor: "hsl(var(--card))",
  borderColor: "hsl(var(--border))",
  borderRadius: "10px",
  fontSize: "12px",
  color: "hsl(var(--card-foreground))",
};

/* ------------------------------------------------------------------------------------------------
 * Page
 * ---------------------------------------------------------------------------------------------- */

export default function UsageControlCenterPage() {
  const [provider, setProvider] = useState<ProviderTab>("all");
  const [range, setRange] = useState<Range>(7);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "ok" | "failed">("all");
  const [authFilter, setAuthFilter] = useState<"all" | "api_key" | "cli_oauth">("all");
  const [data, setData] = useState<UsageOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => setPage(1), [provider, range, debouncedSearch, statusFilter, authFilter]);

  const queryString = useMemo(() => {
    const p = new URLSearchParams({
      provider,
      range: `${range}d`,
      page: String(page),
      pageSize: "25",
      status: statusFilter,
      authMode: authFilter,
    });
    if (debouncedSearch.trim()) p.set("q", debouncedSearch.trim());
    return p.toString();
  }, [provider, range, page, debouncedSearch, statusFilter, authFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiRequest<UsageOverview>(`/api/usage?${queryString}`);
    if (res.ok && res.data) {
      setData(res.data);
      setError(null);
    } else {
      setError(res.error ?? "Could not load usage data.");
    }
    setLoading(false);
  }, [queryString]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshQuota = async (target: ProviderTab) => {
    setSyncing(true);
    setSyncMsg(null);
    const res = await apiRequest<{ ok: boolean }>("/api/usage/quota-sync", { method: "POST", body: { provider: target } });
    setSyncing(false);
    if (!res.ok) setSyncMsg(res.error ?? "Quota refresh failed.");
    await load();
  };

  const exportHref = `/api/usage/export?${new URLSearchParams({
    provider,
    range: `${range}d`,
    status: statusFilter,
    authMode: authFilter,
    ...(debouncedSearch.trim() ? { q: debouncedSearch.trim() } : {}),
  }).toString()}`;

  const providers = data?.providers ?? [];
  const selected = provider === "all" ? null : providers.find((p) => p.provider === provider) ?? null;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* 1. Header, provider switcher, range, export */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Usage &amp; Costs</h1>
          <p className="text-xs text-muted-foreground">
            Live plan quotas, token burn, FinOps savings, smart routing and hard guardrails for every AI provider you connect.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Provider">
            {PROVIDER_TABS.map((t) => {
              const info = t.id === "all" ? null : providers.find((p) => p.provider === t.id);
              const active = provider === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setProvider(t.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                    active ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {info && (
                    <span
                      className={cn("h-1.5 w-1.5 rounded-full", info.connected ? "bg-emerald-400" : "bg-muted-foreground/40")}
                      title={info.connected ? "Connected" : "Not connected"}
                    />
                  )}
                  {t.label}
                </button>
              );
            })}
          </div>
          <div className="inline-flex rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Date range">
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={range === d}
                onClick={() => setRange(d)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-medium",
                  range === d ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {d}d
              </button>
            ))}
          </div>
          <a href={exportHref} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-accent">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
        </div>
      </div>

      {error && (
        <Card className="border-rose-500/30 bg-rose-500/[0.04] p-4 text-xs text-rose-700 dark:text-rose-300">
          {error}{" "}
          <button type="button" className="underline" onClick={() => void load()}>
            Retry
          </button>
        </Card>
      )}

      {!data && loading ? (
        <div className="space-y-4">
          <Skeleton className="h-64 w-full" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
        </div>
      ) : data ? (
        <>
          {/* 2. Plan Quota & Reset Tracker */}
          {provider === "all" ? (
            <AllProvidersQuota providers={providers} now={now} onOpen={setProvider} onRefresh={() => void refreshQuota("all")} syncing={syncing} />
          ) : selected ? (
            <QuotaTracker info={selected} internal={data.internal} now={now} syncing={syncing} onRefresh={() => void refreshQuota(provider)} />
          ) : null}
          {syncMsg && <p className="-mt-3 text-xs text-amber-600 dark:text-amber-400">{syncMsg}</p>}

          {/* 3. FinOps KPI strip */}
          <KpiStrip kpis={data.kpis} range={range} />

          {/* 4. Burn & mix analytics */}
          <BurnAnalytics charts={data.charts} range={range} />

          {/* 5. Routing & guardrails */}
          <RoutingAndGuardrails data={data} onSaved={() => void load()} />

          {/* 6. Ledger */}
          <Ledger
            ledger={data.ledger}
            loading={loading}
            search={search}
            setSearch={setSearch}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            authFilter={authFilter}
            setAuthFilter={setAuthFilter}
            setPage={setPage}
            now={now}
          />
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * 2. Quota tracker
 * ---------------------------------------------------------------------------------------------- */

function StatusPill({ info }: { info: ProviderInfo }) {
  const b = liveBadge(info);
  return (
    <span
      title={info.quota?.error ?? undefined}
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
        b.tone === "live" && "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        b.tone === "telemetry" && "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
        b.tone === "warn" && "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
      )}
    >
      {b.text}
    </span>
  );
}

function WindowColumn({
  title,
  window,
  idleText,
  telemetry,
  now,
  live,
}: {
  title: string;
  window: { utilization: number; resetsAt: string | null } | null | undefined;
  idleText: string;
  telemetry: { tokens: number; runs: number };
  now: number;
  live: boolean;
}) {
  const reset = resetLabel(window?.resetsAt ?? null, now);
  return (
    <div className="flex flex-col gap-3 p-5">
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      {live && window ? (
        <>
          <p className="text-3xl font-bold tabular-nums">
            {pctText(window.utilization)}
            <span className="text-lg text-muted-foreground">%</span>
          </p>
          <Progress value={window.utilization} barClassName={barTone(window.utilization)} className="h-2.5" label={`${title} used`} />
          <p className="text-xs text-muted-foreground">
            {reset ? (
              <>
                Resets {reset.at} · <span className="font-medium text-foreground">{reset.countdown}</span>
              </>
            ) : (
              idleText
            )}
          </p>
        </>
      ) : (
        <>
          <p className="text-3xl font-bold tabular-nums">{formatTokens(telemetry.tokens)}</p>
          <p className="text-xs text-muted-foreground">
            tokens · {telemetry.runs} run{telemetry.runs === 1 ? "" : "s"} in this window
          </p>
          <p className="text-[11px] text-muted-foreground">No plan window for this connection — showing live workspace telemetry.</p>
        </>
      )}
      <p className="mt-auto text-[11px] text-muted-foreground">
        This workspace: {formatTokens(telemetry.tokens)} tokens · {telemetry.runs} runs
      </p>
    </div>
  );
}

function QuotaTracker({
  info,
  internal,
  now,
  syncing,
  onRefresh,
}: {
  info: ProviderInfo;
  internal: UsageOverview["internal"];
  now: number;
  syncing: boolean;
  onRefresh: () => void;
}) {
  if (!info.connected) {
    return (
      <Card className="flex flex-col items-center gap-3 p-8 text-center">
        <Gauge className="h-6 w-6 text-muted-foreground" />
        <p className="text-sm font-semibold">{info.label} is not connected</p>
        <p className="max-w-md text-xs text-muted-foreground">
          Connect it with a CLI subscription or an API key to see its live quota, models and spend here.
        </p>
        <Link href={CONNECT_HREF} className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">
          <Plus className="h-3.5 w-3.5" /> Connect Provider
        </Link>
      </Card>
    );
  }
  const q = info.quota;
  const live = q?.status === "ok";
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <Gauge className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">Plan Quota &amp; Reset Tracker</h2>
          {info.planLabel && <Badge variant="purple">{info.planLabel}</Badge>}
          <StatusPill info={info} />
          {info.authMode && <ModelTag authMode={info.authMode} />}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span>Updated {timeAgo(q?.fetchedAt ?? info.lastSyncedAt, now)}</span>
          <Button size="sm" variant="outline" onClick={onRefresh} disabled={syncing}>
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh now
          </Button>
        </div>
      </div>
      {q?.status === "unavailable" && q.error && (
        <p className="border-b border-border bg-amber-500/[0.06] px-5 py-2 text-[11px] text-amber-700 dark:text-amber-300">{q.error}</p>
      )}
      <div className="grid grid-cols-1 divide-y divide-border lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        <WindowColumn
          title="Session limit · 5H window"
          window={q?.fiveHour}
          idleText="No 5-hour session open — the window starts with your next run."
          telemetry={{ tokens: info.telemetry.tokens5h, runs: info.telemetry.runs5h }}
          now={now}
          live={live}
        />
        <WindowColumn
          title="Weekly limit · 7D window"
          window={q?.sevenDay}
          idleText="Weekly window resets on a rolling basis."
          telemetry={{ tokens: info.telemetry.tokens7d, runs: info.telemetry.runs7d }}
          now={now}
          live={live}
        />
        <InternalUsageColumn internal={internal} scoped={q?.scoped ?? []} />
      </div>
    </Card>
  );
}

function InternalUsageColumn({ internal, scoped }: { internal: UsageOverview["internal"]; scoped: { label: string; utilization: number }[] }) {
  const cells = [
    { label: "Runs today", value: String(internal.runsToday.total), sub: `${internal.runsToday.ok} ok · ${internal.runsToday.failed} failed` },
    { label: "Runs · 7 days", value: String(internal.runs7d.total), sub: `${durationShort(internal.runs7d.runtimeMs)} of agent time` },
    { label: "Tokens today", value: formatTokens(internal.tokensToday.total), sub: `${formatTokens(internal.tokensToday.output)} out · ${formatTokens(internal.tokensToday.cacheReads)} cache` },
    { label: "Tokens · 7 days", value: formatTokens(internal.tokens7d.total), sub: `${formatTokens(internal.tokens7d.output)} out · ${formatTokens(internal.tokens7d.cacheReads)} cache` },
  ];
  return (
    <div className="flex flex-col gap-3 p-5">
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Internal agent usage</p>
      <div className="grid grid-cols-2 gap-2">
        {cells.map((c) => (
          <div key={c.label} className="rounded-lg border border-border bg-muted/30 p-2.5">
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{c.label}</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums leading-tight">{c.value}</p>
            <p className="truncate text-[10.5px] text-muted-foreground">{c.sub}</p>
          </div>
        ))}
      </div>
      <div className="space-y-1">
        {internal.perAgent.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No agent runs in the last 7 days.</p>
        ) : (
          internal.perAgent.slice(0, 5).map((a) => (
            <div key={a.agentId} className="flex items-center justify-between gap-2 text-[11.5px]">
              <span className="truncate font-medium">{a.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {a.runsToday} today · {a.runs7d} this week · {durationShort(a.runtime7dMs)}
              </span>
            </div>
          ))
        )}
      </div>
      {scoped.length > 0 && (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
          {scoped.map((s) => (
            <span key={s.label} className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10.5px] font-medium">
              {s.label}: {pctText(s.utilization)}%
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function AllProvidersQuota({
  providers,
  now,
  onOpen,
  onRefresh,
  syncing,
}: {
  providers: ProviderInfo[];
  now: number;
  onOpen: (p: ProviderTab) => void;
  onRefresh: () => void;
  syncing: boolean;
}) {
  const connected = providers.filter((p) => p.connected);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">Plan Quota &amp; Reset Tracker</h2>
          <Badge variant="outline">{connected.length} connected</Badge>
        </div>
        <Button size="sm" variant="outline" onClick={onRefresh} disabled={syncing || connected.length === 0}>
          {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh all
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
        {providers.map((p) => {
          if (!p.connected) {
            return (
              <Link
                key={p.provider}
                href={CONNECT_HREF}
                className="flex min-h-[148px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground"
              >
                <Plus className="h-4 w-4" />
                <span className="font-medium">{p.label}</span>
                <span>Connect Provider</span>
              </Link>
            );
          }
          const q = p.quota;
          const live = q?.status === "ok";
          const rows = [
            { label: "5H session", w: q?.fiveHour, tokens: p.telemetry.tokens5h },
            { label: "7D weekly", w: q?.sevenDay, tokens: p.telemetry.tokens7d },
          ];
          return (
            <button
              key={p.provider}
              type="button"
              onClick={() => onOpen(p.provider)}
              className="flex flex-col gap-3 rounded-xl border border-border p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="h-2 w-2 rounded-full" style={{ background: PROVIDER_COLOR[p.provider] }} />
                    {p.label}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">{p.planLabel ?? "Connected"}</p>
                </div>
                <StatusPill info={p} />
              </div>
              {rows.map((r) => (
                <div key={r.label} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-muted-foreground">{r.label}</span>
                    <span className="font-semibold tabular-nums">{live && r.w ? `${pctText(r.w.utilization)}%` : `${formatTokens(r.tokens)} tok`}</span>
                  </div>
                  {live && r.w ? (
                    <>
                      <Progress value={r.w.utilization} barClassName={barTone(r.w.utilization)} className="h-1.5" />
                      {r.w.resetsAt && <p className="text-[10.5px] text-muted-foreground">Resets {resetLabel(r.w.resetsAt, now)?.countdown}</p>}
                    </>
                  ) : (
                    <div className="h-1.5 rounded-full bg-secondary" />
                  )}
                </div>
              ))}
              <span className="text-[11px] font-medium text-primary">Open full tracker →</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------------------------------------
 * 3. KPI strip
 * ---------------------------------------------------------------------------------------------- */

function KpiCard({
  label,
  icon,
  value,
  sub,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  value: string;
  sub: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        {icon}
      </div>
      <p className="mt-1.5 text-2xl font-bold tabular-nums">{value}</p>
      <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>
      {children}
    </Card>
  );
}

function KpiStrip({ kpis, range }: { kpis: UsageOverview["kpis"]; range: Range }) {
  const budget = kpis.monthlyBudgetUsd ?? 0;
  const overCap = budget > 0 && kpis.projected30dUsd > budget;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        label={`Total tokens · ${range}d`}
        icon={<Cpu className="h-4 w-4 text-primary" />}
        value={formatTokens(kpis.totalTokens)}
        sub={
          <>
            Cache hit {kpis.cacheHitPct === null ? "—" : `${kpis.cacheHitPct}%`} · saved {formatCurrency(kpis.cacheSavingsUsd)}
            <span className="block">
              {formatTokens(kpis.inputTokens)} in · {formatTokens(kpis.outputTokens)} out · {formatTokens(kpis.cachedTokens)} cached
            </span>
          </>
        }
      />
      <KpiCard
        label={`BYOK API spend · ${range}d`}
        icon={<DollarSign className="h-4 w-4 text-emerald-500" />}
        value={formatCurrency(kpis.byokSpendUsd)}
        sub={
          <>
            30-day forecast{" "}
            <span className={cn("font-medium", overCap ? "text-rose-600 dark:text-rose-400" : "text-foreground")}>{formatCurrency(kpis.projected30dUsd)}</span>
            {budget > 0 && <> of {formatCurrency(budget)} cap</>}
            <span className="block">
              MTD {formatCurrency(kpis.mtdSpendUsd)} · {kpis.apiRuns} API run{kpis.apiRuns === 1 ? "" : "s"}
            </span>
          </>
        }
      >
        {budget > 0 && <Progress value={(kpis.mtdSpendUsd / budget) * 100} className="mt-2 h-1.5" />}
      </KpiCard>
      <KpiCard
        label="CLI subscription savings"
        icon={<PiggyBank className="h-4 w-4 text-violet-500" />}
        value={formatCurrency(kpis.cliSavingsUsd)}
        sub={
          <>
            API value of {kpis.cliRuns} subscription run{kpis.cliRuns === 1 ? "" : "s"} at list price
            <span className="block">Billed by your plan, not per token</span>
          </>
        }
      />
      <KpiCard
        label="Avg per completed task"
        icon={<Target className="h-4 w-4 text-amber-500" />}
        value={kpis.avgCostPerTaskUsd === null ? "—" : formatCurrency(kpis.avgCostPerTaskUsd)}
        sub={
          kpis.completedTasks > 0 ? (
            <>
              {formatTokens(kpis.avgTokensPerTask)} tokens / task · {kpis.completedTasks} task{kpis.completedTasks === 1 ? "" : "s"} done
            </>
          ) : (
            <>
              No tasks completed in this range
              {kpis.avgTokensPerRun !== null && <span className="block">{formatTokens(kpis.avgTokensPerRun)} tokens per run</span>}
            </>
          )
        }
      />
      <p className="text-[10.5px] text-muted-foreground sm:col-span-2 xl:col-span-4">{kpis.pricingNote}</p>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * 4. Burn & mix analytics
 * ---------------------------------------------------------------------------------------------- */

function BurnAnalytics({ charts, range }: { charts: UsageOverview["charts"]; range: Range }) {
  const daily = charts.daily.map((d) => ({ ...d, label: d.date.slice(5), spend: d.costUsd || d.apiValueUsd }));
  const hasDaily = daily.some((d) => d.input + d.output + d.cached > 0);
  const totalMix = charts.modelMix.reduce((s, m) => s + m.tokens, 0);
  const deptHeight = Math.max(120, charts.byDepartment.length * 44);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
      <Card className="p-5 xl:col-span-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-primary" /> Daily token burn &amp; cost · {range}d
          </h3>
          <span className="text-[10.5px] text-muted-foreground">Bars: tokens · line: $ (BYOK spend, or API value for CLI runs)</span>
        </div>
        {hasDaily ? (
          <ChartFrame className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={daily} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                <YAxis yAxisId="t" tickFormatter={(v: number) => formatTokens(v)} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} width={54} />
                <YAxis
                  yAxisId="c"
                  orientation="right"
                  tickFormatter={(v: number) => `$${v.toFixed(v < 1 ? 2 : 0)}`}
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: number, name: string) => (name === "Cost" ? [formatCurrency(v), name] : [formatTokens(v), name])} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar yAxisId="t" dataKey="input" name="Input" stackId="a" fill={SERIES.input} />
                <Bar yAxisId="t" dataKey="output" name="Output" stackId="a" fill={SERIES.output} />
                <Bar yAxisId="t" dataKey="cached" name="Cached" stackId="a" fill={SERIES.cached} radius={[3, 3, 0, 0]} />
                <Line yAxisId="c" dataKey="spend" name="Cost" stroke={SERIES.cost} strokeWidth={2} dot={false} type="monotone" />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartFrame>
        ) : (
          <EmptyChart text="No model runs in this range yet." />
        )}
      </Card>

      <Card className="p-5 xl:col-span-2">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="h-4 w-4 text-violet-500" /> Live model share
        </h3>
        {totalMix > 0 ? (
          <div className="flex flex-col items-center gap-4 sm:flex-row xl:flex-col 2xl:flex-row">
            <ChartFrame className="h-44 w-44 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={charts.modelMix} dataKey="tokens" nameKey="model" innerRadius="62%" outerRadius="95%" paddingAngle={2} stroke="none">
                    {charts.modelMix.map((m, i) => (
                      <Cell key={m.model} fill={MIX_COLORS[i % MIX_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => formatTokens(v)} />
                </PieChart>
              </ResponsiveContainer>
            </ChartFrame>
            <div className="w-full min-w-0 space-y-1.5">
              {charts.modelMix.slice(0, 8).map((m, i) => (
                <div key={m.model} className="flex items-center gap-2 text-[11.5px]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: MIX_COLORS[i % MIX_COLORS.length] }} />
                  <span className="min-w-0 flex-1 truncate font-mono">{m.model}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{Math.round((m.tokens / totalMix) * 100)}%</span>
                  <span className="w-14 shrink-0 text-right font-medium tabular-nums">{formatTokens(m.tokens)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <EmptyChart text="Model mix appears after the first run." />
        )}
      </Card>

      <Card className="p-5 xl:col-span-5">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <Cpu className="h-4 w-4 text-primary" /> Tokens &amp; spend by department · {range}d
        </h3>
        {charts.byDepartment.length ? (
          <ChartFrame className="w-full">
            <div style={{ height: deptHeight }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={charts.byDepartment} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v: number) => formatTokens(v)} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(v: number, _n: string, item: { payload?: { costUsd?: number; runs?: number } }) => [
                      `${formatTokens(v)} tokens · ${formatCurrency(item.payload?.costUsd ?? 0)} · ${item.payload?.runs ?? 0} runs`,
                      "Usage",
                    ]}
                  />
                  <Bar dataKey="tokens" fill={SERIES.input} radius={[0, 4, 4, 0]} barSize={18} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartFrame>
        ) : (
          <EmptyChart text="No department usage in this range." small />
        )}
      </Card>
    </div>
  );
}

function EmptyChart({ text, small }: { text: string; small?: boolean }) {
  return (
    <div className={cn("flex items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground", small ? "h-24" : "h-56")}>
      {text}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * 5. Smart routing & hard guardrails
 * ---------------------------------------------------------------------------------------------- */

function ThresholdBadges() {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge variant="yellow">75% Warning</Badge>
      <Badge variant="purple">90% Throttle</Badge>
      <Badge variant="red">100% Auto-Pause</Badge>
    </div>
  );
}

function UsageBar({ used, limit }: { used: number; limit: number }) {
  const p = limit > 0 ? (used / limit) * 100 : 0;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>
          Today {formatTokens(used)} / {formatTokens(limit)}
        </span>
        <span className="tabular-nums">{Math.round(p)}%</span>
      </div>
      <Progress value={p} barClassName={barTone(p)} className="h-1.5" />
    </div>
  );
}

function RoutingAndGuardrails({ data, onSaved }: { data: UsageOverview; onSaved: () => void }) {
  const updateCompanyBudgets = useWorkspaceStore((s) => s.updateCompanyBudgets);
  const updateDepartmentTokenLimit = useWorkspaceStore((s) => s.updateDepartmentTokenLimit);
  const updateAgentTokenLimit = useWorkspaceStore((s) => s.updateAgentTokenLimit);
  const g = data.guardrails;

  const [rules, setRules] = useState<RoutingRules>(data.routingRules);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesMsg, setRulesMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const rulesKey = JSON.stringify(data.routingRules);
  useEffect(() => setRules(data.routingRules), [rulesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const [capDraft, setCapDraft] = useState(String(g.company.monthlyBudgetUsd));
  const [companyTokDraft, setCompanyTokDraft] = useState(String(g.company.dailyTokenLimit));
  const [deptId, setDeptId] = useState(g.departments[0]?.id ?? "");
  const dept = g.departments.find((d) => d.id === deptId) ?? g.departments[0];
  const [deptDraft, setDeptDraft] = useState(dept ? String(dept.dailyTokenLimit) : "");
  const [agentId, setAgentId] = useState(g.agents[0]?.id ?? "");
  const agent = g.agents.find((a) => a.id === agentId) ?? g.agents[0];
  const [agentDraft, setAgentDraft] = useState(agent ? String(agent.dailyTokenLimit) : "");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setCapDraft(String(g.company.monthlyBudgetUsd));
    setCompanyTokDraft(String(g.company.dailyTokenLimit));
  }, [g.company.monthlyBudgetUsd, g.company.dailyTokenLimit]);
  useEffect(() => setDeptDraft(dept ? String(dept.dailyTokenLimit) : ""), [dept?.id, dept?.dailyTokenLimit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setAgentDraft(agent ? String(agent.dailyTokenLimit) : ""), [agent?.id, agent?.dailyTokenLimit]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      onSaved();
    } finally {
      setBusy(null);
    }
  };

  const saveRules = async () => {
    setSavingRules(true);
    setRulesMsg(null);
    const res = await apiRequest<{ rules: RoutingRules }>("/api/usage/routing-rules", {
      method: "POST",
      body: { autoFallback: rules.autoFallback, complexityRouting: rules.complexityRouting },
    });
    setSavingRules(false);
    if (res.ok) {
      setRulesMsg({ ok: true, text: "Routing rules saved. They apply to the next model run." });
      onSaved();
    } else {
      setRulesMsg({ ok: false, text: res.error ?? "Could not save routing rules." });
    }
  };

  const fb = rules.autoFallback;
  const cx = rules.complexityRouting;
  const num = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const capPct = g.company.monthlyBudgetUsd > 0 ? (g.company.mtdSpendUsd / g.company.monthlyBudgetUsd) * 100 : 0;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
      {/* Routing */}
      <Card className="flex flex-col p-5 xl:col-span-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Route className="h-4 w-4 text-primary" /> Smart routing &amp; auto-fallback
        </h3>
        <div className="mt-4 space-y-4">
          <div className="space-y-3 rounded-xl border border-border p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium">Auto-fallback on quota pressure</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
                  When the primary provider&apos;s 5H session reaches{" "}
                  <input
                    type="number"
                    min={50}
                    max={99}
                    value={fb.thresholdPct}
                    onChange={(e) => setRules({ ...rules, autoFallback: { ...fb, thresholdPct: Math.min(99, Math.max(50, num(e.target.value))) } })}
                    className="mx-0.5 inline-block h-6 w-12 rounded border border-input bg-background px-1 text-center text-[11.5px] font-semibold text-foreground"
                    aria-label="Fallback threshold percent"
                  />
                  %, route non-critical work to the fallback model. Also used when a token ceiling passes 90%.
                </p>
              </div>
              <Switch checked={fb.enabled} onCheckedChange={(v) => setRules({ ...rules, autoFallback: { ...fb, enabled: v } })} ariaLabel="Enable auto-fallback" />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-muted-foreground">Fallback model</p>
              <ModelPicker value={fb.fallbackModel} onChange={(id) => setRules({ ...rules, autoFallback: { ...fb, fallbackModel: id } })} placeholder="Choose a fallback model" />
            </div>
            <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <input
                type="checkbox"
                checked={fb.exemptCritical}
                onChange={(e) => setRules({ ...rules, autoFallback: { ...fb, exemptCritical: e.target.checked } })}
                className="h-3.5 w-3.5 accent-primary"
              />
              Keep critical-priority tasks on their own model
            </label>
          </div>

          <div className="space-y-3 rounded-xl border border-border p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-medium">Task-complexity routing</p>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">Low/medium priority → simple model · high/critical → complex model.</p>
              </div>
              <Switch checked={cx.enabled} onCheckedChange={(v) => setRules({ ...rules, complexityRouting: { ...cx, enabled: v } })} ariaLabel="Enable complexity routing" />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">Simple tasks</p>
                <ModelPicker value={cx.simpleModel} onChange={(id) => setRules({ ...rules, complexityRouting: { ...cx, simpleModel: id } })} allowClear clearLabel="Agent's own model" />
              </div>
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">Complex tasks</p>
                <ModelPicker value={cx.complexModel} onChange={(id) => setRules({ ...rules, complexityRouting: { ...cx, complexModel: id } })} allowClear clearLabel="Agent's own model" />
              </div>
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className={cn("text-[11px]", rulesMsg ? (rulesMsg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400") : "text-muted-foreground")}>
            {rulesMsg?.text ?? (rules.updatedAt ? `Last saved ${new Date(rules.updatedAt).toLocaleString()}` : "Not saved yet")}
          </p>
          <Button size="sm" onClick={() => void saveRules()} disabled={savingRules}>
            {savingRules ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save routing rules
          </Button>
        </div>
      </Card>

      {/* Guardrails */}
      <Card className="p-5 xl:col-span-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Sliders className="h-4 w-4 text-primary" /> Budget &amp; token ceilings
          </h3>
          <ThresholdBadges />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="flex flex-col gap-2.5 rounded-xl border border-border p-3.5">
            <p className="text-[13px] font-semibold">Company</p>
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>Monthly spend cap (USD)</span>
              <Input type="number" min={0} value={capDraft} onChange={(e) => setCapDraft(e.target.value)} className="h-9 w-full" />
            </label>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>MTD {formatCurrency(g.company.mtdSpendUsd)}</span>
                <span>{Math.round(capPct)}%</span>
              </div>
              <Progress value={capPct} barClassName={barTone(capPct)} className="h-1.5" />
            </div>
            <label className="space-y-1 text-[11px] text-muted-foreground">
              <span>Daily token limit</span>
              <Input type="number" min={0} step={50000} value={companyTokDraft} onChange={(e) => setCompanyTokDraft(e.target.value)} className="h-9 w-full" />
            </label>
            <UsageBar used={g.company.tokensToday} limit={g.company.dailyTokenLimit} />
            <Button size="sm" className="mt-auto" disabled={busy === "company"} onClick={() => void run("company", () => updateCompanyBudgets(num(capDraft), num(companyTokDraft)))}>
              {busy === "company" ? "Saving…" : "Update company limits"}
            </Button>
          </div>

          <div className="flex flex-col gap-2.5 rounded-xl border border-border p-3.5">
            <p className="text-[13px] font-semibold">Department</p>
            {dept ? (
              <>
                <label className="space-y-1 text-[11px] text-muted-foreground">
                  <span>Department</span>
                  <Select value={dept.id} onChange={(e) => setDeptId(e.target.value)} className="h-9 w-full">
                    {g.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="space-y-1 text-[11px] text-muted-foreground">
                  <span>Daily token limit</span>
                  <Input type="number" min={50000} step={50000} value={deptDraft} onChange={(e) => setDeptDraft(e.target.value)} className="h-9 w-full" />
                </label>
                <UsageBar used={dept.tokensToday} limit={dept.dailyTokenLimit} />
                <Button size="sm" className="mt-auto" disabled={busy === "dept"} onClick={() => void run("dept", () => updateDepartmentTokenLimit(dept.id, num(deptDraft)))}>
                  {busy === "dept" ? "Saving…" : "Update department limit"}
                </Button>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">No departments yet.</p>
            )}
          </div>

          <div className="flex flex-col gap-2.5 rounded-xl border border-border p-3.5">
            <p className="text-[13px] font-semibold">Agent</p>
            {agent ? (
              <>
                <label className="space-y-1 text-[11px] text-muted-foreground">
                  <span>Agent</span>
                  <Select value={agent.id} onChange={(e) => setAgentId(e.target.value)} className="h-9 w-full">
                    {g.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="space-y-1 text-[11px] text-muted-foreground">
                  <span>Daily token limit</span>
                  <Input type="number" min={50000} step={25000} value={agentDraft} onChange={(e) => setAgentDraft(e.target.value)} className="h-9 w-full" />
                </label>
                <UsageBar used={agent.tokensToday} limit={agent.dailyTokenLimit} />
                <Button size="sm" className="mt-auto" disabled={busy === "agent"} onClick={() => void run("agent", () => updateAgentTokenLimit(agent.id, num(agentDraft)))}>
                  {busy === "agent" ? "Saving…" : "Update agent limit"}
                </Button>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">No agents yet.</p>
            )}
          </div>
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-[11px] text-muted-foreground">
          <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          Enforced by the AI gateway before every run: an alert at 75%, non-critical work moves to the fallback model at 90%, and runs pause at 100% until 00:00 UTC. API spend over the monthly cap auto-pauses the company.
        </p>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * 6. Ledger
 * ---------------------------------------------------------------------------------------------- */

function Ledger({
  ledger,
  loading,
  search,
  setSearch,
  statusFilter,
  setStatusFilter,
  authFilter,
  setAuthFilter,
  setPage,
  now,
}: {
  ledger: UsageOverview["ledger"];
  loading: boolean;
  search: string;
  setSearch: (v: string) => void;
  statusFilter: "all" | "ok" | "failed";
  setStatusFilter: (v: "all" | "ok" | "failed") => void;
  authFilter: "all" | "api_key" | "cli_oauth";
  setAuthFilter: (v: "all" | "api_key" | "cli_oauth") => void;
  setPage: (p: number) => void;
  now: number;
}) {
  const pages = Math.max(1, Math.ceil(ledger.total / ledger.pageSize));
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border p-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="text-sm font-semibold">AI run &amp; token ledger</h3>
          <p className="text-[11px] text-muted-foreground">Every model call your agents and Jarvis made, with tokens, duration, cost and outcome.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search agent, project, model…" className="h-9 w-56 pl-8 text-xs" />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | "ok" | "failed")} className="h-9 text-xs" aria-label="Status filter">
            <option value="all">All statuses</option>
            <option value="ok">Succeeded</option>
            <option value="failed">Failed</option>
          </Select>
          <Select value={authFilter} onChange={(e) => setAuthFilter(e.target.value as "all" | "api_key" | "cli_oauth")} className="h-9 text-xs" aria-label="Auth filter">
            <option value="all">CLI + API</option>
            <option value="cli_oauth">CLI subscription</option>
            <option value="api_key">API key</option>
          </Select>
        </div>
      </div>
      <div className="relative overflow-x-auto">
        {loading && <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-primary/60" />}
        <table className="w-full min-w-[980px] text-xs">
          <thead className="bg-muted/40 text-[10.5px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 text-left font-semibold">Time</th>
              <th className="px-3 py-2.5 text-left font-semibold">Agent / Project</th>
              <th className="px-3 py-2.5 text-left font-semibold">Model</th>
              <th className="px-3 py-2.5 text-right font-semibold">Input</th>
              <th className="px-3 py-2.5 text-right font-semibold">Output</th>
              <th className="px-3 py-2.5 text-right font-semibold">Cache</th>
              <th className="px-3 py-2.5 text-right font-semibold">Duration</th>
              <th className="px-3 py-2.5 text-right font-semibold">Cost</th>
              <th className="px-4 py-2.5 text-left font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {ledger.rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-muted-foreground">
                  No runs match these filters.
                </td>
              </tr>
            ) : (
              ledger.rows.map((r) => (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground" title={new Date(r.timestamp).toLocaleString()}>
                    {timeAgo(r.timestamp, now)}
                  </td>
                  <td className="px-3 py-2.5">
                    <p className="font-medium">{r.agentName}</p>
                    <p className="text-[10.5px] text-muted-foreground">{r.projectName ?? r.departmentName}</p>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: PROVIDER_COLOR[r.provider] }} />
                      <span className="font-mono text-[11px]">{r.model}</span>
                      <ModelTag authMode={r.authMode} />
                    </div>
                    {r.routedFrom && <p className="mt-0.5 text-[10px] text-violet-600 dark:text-violet-400">↪ routed from {r.routedFrom}</p>}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatTokens(r.inputTokens)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatTokens(r.outputTokens)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{formatTokens(r.cachedTokens)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.durationSec.toFixed(1)}s</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {r.authMode === "api_key" ? (
                      formatCurrency(r.costUsd)
                    ) : (
                      <span title={`API list value ${formatCurrency(r.apiValueUsd)}`} className="text-muted-foreground">
                        $0.00
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">{r.status === "ok" ? <Badge variant="green">Succeeded</Badge> : <Badge variant="red">Failed</Badge>}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
        <span>
          {ledger.total === 0 ? "0 runs" : `${(ledger.page - 1) * ledger.pageSize + 1}–${Math.min(ledger.total, ledger.page * ledger.pageSize)} of ${ledger.total} runs`}
        </span>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label="Previous page" disabled={ledger.page <= 1} onClick={() => setPage(ledger.page - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="tabular-nums">
            {ledger.page} / {pages}
          </span>
          <Button size="icon" variant="ghost" aria-label="Next page" disabled={ledger.page >= pages} onClick={() => setPage(ledger.page + 1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Card>
  );
}
