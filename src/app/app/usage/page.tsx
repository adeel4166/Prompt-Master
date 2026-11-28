"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { AlertTriangle, DollarSign, Cpu, TrendingUp, Sliders, Sparkles, Terminal, KeyRound, ShieldCheck } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Progress, Select } from "@/components/ui/primitives";
import { ChartFrame } from "@/components/ui/chart-frame";
import { AgentAvatar } from "@/components/ui/status-ui";
import { formatCurrency, formatMetric, formatTokens, pct as safePct } from "@/lib/utils";
import type { ModelId, AIAuthMethod } from "@/lib/types";

const MODEL_COLORS: Record<ModelId, string> = {
  "claude-sonnet-4": "#3b82f6",
  "claude-sonnet-4-6": "#2563eb",
  "claude-opus-4": "#8b5cf6",
  "gpt-4.1": "#10b981",
  "gpt-5-codex": "#059669",
  "gemini-2.5-pro": "#f59e0b",
  "claude-haiku-3.5": "#06b6d4",
};

type AuthTelemetryFilter = "all" | "api_key" | "cli_oauth";

export default function UsageAndCostsPage() {
  const company = useWorkspaceStore((s) => s.company);
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const usageHistory = useWorkspaceStore((s) => s.usageHistory);
  const usageHistoryComplete = useWorkspaceStore((s) => s.usageHistoryComplete);
  const usageTotals = useWorkspaceStore((s) => s.usageTotals);
  const updateCompanyBudgets = useWorkspaceStore((s) => s.updateCompanyBudgets);
  const updateDepartmentTokenLimit = useWorkspaceStore((s) => s.updateDepartmentTokenLimit);
  const updateAgentTokenLimit = useWorkspaceStore((s) => s.updateAgentTokenLimit);

  const [range, setRange] = useState<7 | 14 | 30>(30);
  const [authFilter, setAuthFilter] = useState<AuthTelemetryFilter>("all");
  const [companyBudgetDraft, setCompanyBudgetDraft] = useState(String(company.monthlyBudgetUsd));
  const [companyTokenDraft, setCompanyTokenDraft] = useState(String(company.todayTokenLimit));
  const [selectedDeptId, setSelectedDeptId] = useState(departments[0]?.id ?? "");
  const [deptCapDraft, setDeptCapDraft] = useState(departments[0] ? String(departments[0].tokenLimit) : "");
  const [selectedAgentId, setSelectedAgentId] = useState(agents[0]?.id ?? "");
  const [agentCapDraft, setAgentCapDraft] = useState(agents[0] ? String(agents[0].tokenLimit) : "");

  const slicedHistory = useMemo(() => {
    const cutoff = new Date(Date.now() - range * 86_400_000).toISOString().slice(0, 10);
    return usageHistory.filter((d) => d.date >= cutoff);
  }, [usageHistory, range]);
  const hasUsage = slicedHistory.length > 0;
  // Accurate server totals cover the full 30-day window; use them for the 30d headline numbers.
  const useServerTotals = range === 30 && usageTotals !== null && usageTotals.days >= 30;

  const totalTokensRange = useMemo(() => {
    if (useServerTotals && usageTotals) {
      if (authFilter === "api_key") return usageTotals.apiKeyTokens;
      if (authFilter === "cli_oauth") return usageTotals.cliSubscriptionTokens;
      return usageTotals.totalTokens;
    }
    return slicedHistory.reduce((s, d) => {
      if (authFilter === "api_key") return s + (d.byAuthMethod?.api_key ?? 0);
      if (authFilter === "cli_oauth") return s + (d.byAuthMethod?.cli_oauth ?? 0);
      return s + d.tokens;
    }, 0);
  }, [slicedHistory, authFilter, useServerTotals, usageTotals]);

  const totalCostRange = useMemo(() => {
    if (authFilter === "cli_oauth") return 0; // CLI subscription runs carry no metered API cost
    if (useServerTotals && usageTotals) return usageTotals.apiKeyCostUsd;
    return slicedHistory.reduce((s, d) => s + d.costUsd, 0);
  }, [slicedHistory, authFilter, useServerTotals, usageTotals]);

  // Linear projection from observed spend; only meaningful when the log window is complete.
  const canProject = usageHistoryComplete || useServerTotals;
  const monthEndForecast = authFilter === "cli_oauth" ? 0 : canProject ? (totalCostRange / range) * 30 : null;
  const cacheRates = agents.map((a) => a.cacheHitRate).filter((v): v is number => v !== null);
  const avgCacheHit = cacheRates.length > 0 ? Math.round(cacheRates.reduce((s, v) => s + v, 0) / cacheRates.length) : null;
  const totalTokensAll = usageTotals ? usageTotals.apiKeyTokens + usageTotals.cliSubscriptionTokens : 0;
  const cliShare = usageTotals && totalTokensAll > 0 ? safePct(usageTotals.cliSubscriptionTokens, totalTokensAll) : null;
  const agentsNearCap = agents.filter((a) => a.tokensUsed !== null && a.tokenLimit > 0 && a.tokensUsed / a.tokenLimit >= 0.8);

  const filteredAgents = useMemo(() => {
    if (authFilter === "all") return agents;
    if (authFilter === "cli_oauth") {
      return agents.filter((a) => a.credentialSource === "cli_session" || a.credentialSource === "auto");
    }
    return agents.filter((a) => a.credentialSource === "api_key" || a.credentialSource === "auto");
  }, [agents, authFilter]);

  const deptChartData = useMemo(() => {
    return departments.map((d) => {
      const tokens = slicedHistory.reduce((sum, day) => sum + (day.byDepartment[d.id] ?? 0), 0);
      return {
        name: d.name,
        tokensM: Number((tokens / 1_000_000).toFixed(2)),
        spentUsd: d.spentUsd ?? 0,
      };
    });
  }, [departments, slicedHistory]);

  const modelChartData = useMemo(() => {
    const sums: Record<string, number> = {};
    slicedHistory.forEach((d) => {
      Object.entries(d.byModel as Record<string, number>).forEach(([m, v]) => {
        sums[m] = (sums[m] ?? 0) + (v ?? 0);
      });
    });
    const fallback = ["#64748b", "#a855f7", "#ec4899", "#14b8a6"];
    return Object.keys(sums)
      .filter((m) => sums[m] > 0)
      .map((m, i) => ({
        name: m,
        tokens: sums[m],
        value: sums[m],
        color: MODEL_COLORS[m as ModelId] ?? fallback[i % fallback.length],
      }));
  }, [slicedHistory]);

  const agentChartData = useMemo(() => {
    return agents
      .filter((a): a is typeof a & { tokensUsed: number } => a.tokensUsed !== null && a.tokensUsed > 0)
      .sort((a, b) => b.tokensUsed - a.tokensUsed)
      .slice(0, 8)
      .map((a) => ({
        name: a.name.split(" ")[0],
        tokensK: Math.round(a.tokensUsed / 1000),
        limitK: Math.round(a.tokenLimit / 1000),
      }));
  }, [agents]);

  const timeSeriesData = useMemo(
    () =>
      slicedHistory.map((d) => ({
        date: d.date,
        tokensM: Number((d.tokens / 1_000_000).toFixed(2)),
        costUsd: d.costUsd,
      })),
    [slicedHistory]
  );

  const tooltipStyle = {
    backgroundColor: "hsl(var(--card))",
    borderColor: "hsl(var(--border))",
    borderRadius: "10px",
    fontSize: "12px",
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header & Dual Filter Bar */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Usage & Costs</h1>
          <p className="text-xs text-muted-foreground">
            Token telemetry, BYOK spend forecast, CLI subscription allowance isolation, and hard auto-pause limits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Auth Method Filter */}
          <div className="inline-flex rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Auth telemetry filter">
            <button
              type="button"
              role="tab"
              aria-selected={authFilter === "all"}
              onClick={() => setAuthFilter("all")}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                authFilter === "all" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All Runs
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authFilter === "api_key"}
              onClick={() => setAuthFilter("api_key")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                authFilter === "api_key" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <KeyRound className="h-3 w-3" /> API Key Spend ($)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authFilter === "cli_oauth"}
              onClick={() => setAuthFilter("cli_oauth")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                authFilter === "cli_oauth" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Terminal className="h-3 w-3" /> CLI Subscription Allowance
            </button>
          </div>

          {/* Date Range Selector */}
          <div className="inline-flex rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Date range">
            {([7, 14, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                role="tab"
                aria-selected={range === days}
                onClick={() => setRange(days)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  range === days ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Last {days}d
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Subscription vs BYOK Callout Banner */}
      <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
          <span className="text-muted-foreground">
            <strong className="text-foreground">Dual-Auth Telemetry Isolation:</strong> CLI subscription runs and BYOK API-key runs are metered separately, so direct API spend can be forecast without distortion from flat subscription allowances.
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {cliShare === null ? (
            <Badge variant="outline" className="text-[10px]">No usage recorded in the last 30d</Badge>
          ) : (
            <>
              <Badge variant="blue" className="text-[10px]">{cliShare}% CLI Subscription</Badge>
              <Badge variant="purple" className="text-[10px]">{100 - cliShare}% BYOK API Key</Badge>
            </>
          )}
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Tokens ({range}d)</span>
            <Cpu className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">{formatTokens(totalTokensRange)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Today: {formatTokens(company.todayTokens)} / {formatTokens(company.todayTokenLimit)}
          </p>
          <Progress value={safePct(company.todayTokens, company.todayTokenLimit)} className="mt-2 h-1.5" />
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>API Spend ({range}d)</span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">{formatCurrency(totalCostRange)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {authFilter === "cli_oauth" ? (
              <span className="text-sky-600 dark:text-sky-400 font-medium">
                Included in flat CLI subscription ($0 token charge)
              </span>
            ) : (
              <>MTD: {formatCurrency(company.monthToDateUsd)} / {formatCurrency(company.monthlyBudgetUsd)}</>
            )}
          </p>
          <Progress
            value={authFilter === "cli_oauth" ? 0 : safePct(company.monthToDateUsd, company.monthlyBudgetUsd)}
            className="mt-2 h-1.5"
          />
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>30-Day Projection</span>
            <TrendingUp className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">{formatCurrency(monthEndForecast)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {authFilter === "cli_oauth" ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                Zero direct API billing risk from subscription tasks
              </span>
            ) : monthEndForecast === null ? (
              <span>Not enough complete usage data to project</span>
            ) : monthEndForecast <= company.monthlyBudgetUsd ? (
              <span className="text-emerald-600 dark:text-emerald-400">
                On track · {formatCurrency(company.monthlyBudgetUsd - monthEndForecast)} under cap
              </span>
            ) : (
              <span className="text-rose-600 dark:text-rose-400">
                Projected {formatCurrency(monthEndForecast - company.monthlyBudgetUsd)} over cap
              </span>
            )}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Avg Prompt Cache Hit</span>
            <Sparkles className="h-4 w-4 text-violet-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">{formatMetric(avgCacheHit, "%")}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {avgCacheHit === null ? "No agent usage recorded today" : `Averaged across ${cacheRates.length} agent(s) with usage today`}
          </p>
        </Card>
      </div>

      {/* Budget threshold alerts (derived from live per-agent usage) */}
      {agentsNearCap.length > 0 && (
        <Card className="border-amber-500/35 bg-amber-500/[0.04]">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" /> Agents Above 80% of Daily Token Limit ({agentsNearCap.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
            {agentsNearCap.map((a) => (
              <div key={a.id} className="flex items-start justify-between gap-3 rounded-xl border border-amber-500/25 bg-card p-3.5">
                <div>
                  <p className="font-semibold">{a.name} crossed the 80% warning threshold</p>
                  <p className="mt-1 text-muted-foreground">
                    {formatTokens(a.tokensUsed)} / {formatTokens(a.tokenLimit)} daily tokens ({safePct(a.tokensUsed, a.tokenLimit)}%). Auto-pause triggers at 100% unless the cap is adjusted.
                  </p>
                </div>
                <Link href={`/app/agents/${a.id}`} className="shrink-0 font-semibold text-primary hover:underline">
                  Inspect →
                </Link>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {!usageHistoryComplete && hasUsage && (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          Charts below are built from the most recent 100 usage events only; older days in the selected range may be missing.
          {useServerTotals ? " Headline 30-day totals above use complete server aggregates." : ""}
        </p>
      )}

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Token Burn & Daily Cost Over Time ({range}d)</CardTitle>
          </CardHeader>
          <CardContent>
            {!hasUsage ? (
              <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">No usage recorded in this range yet.</div>
            ) : (
            <ChartFrame className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={timeSeriesData}>
                  <defs>
                    <linearGradient id="tokGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={18} />
                  <YAxis tick={{ fontSize: 11 }} unit="M" />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Area type="monotone" dataKey="tokensM" stroke="#3b82f6" strokeWidth={2} fill="url(#tokGrad)" name="Tokens (M)" />
                </AreaChart>
              </ResponsiveContainer>
            </ChartFrame>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Tokens by Department ({range}d, Millions)</CardTitle>
          </CardHeader>
          <CardContent>
            {!hasUsage || deptChartData.length === 0 ? (
              <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">No usage recorded in this range yet.</div>
            ) : (
            <ChartFrame className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={deptChartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit="M" />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="tokensM" fill="#6366f1" radius={[6, 6, 0, 0]} name="Tokens (M)" />
                </BarChart>
              </ResponsiveContainer>
            </ChartFrame>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Today&apos;s Token Usage by Agent (Top 8, Thousands)</CardTitle>
          </CardHeader>
          <CardContent>
            {agentChartData.length === 0 ? (
              <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">No per-agent usage reported for today.</div>
            ) : (
            <ChartFrame className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={agentChartData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis type="number" tick={{ fontSize: 11 }} unit="K" />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={68} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="tokensK" fill="#10b981" radius={[0, 6, 6, 0]} name="Used (K)" />
                </BarChart>
              </ResponsiveContainer>
            </ChartFrame>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Token Share by Model ({range}d)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col sm:flex-row items-center gap-4">
            {modelChartData.length === 0 ? (
              <div className="flex h-56 w-full items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">No model usage recorded in this range yet.</div>
            ) : (
            <>
            <ChartFrame className="h-56 w-56 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={modelChartData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={85} paddingAngle={3}>
                    {modelChartData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </ChartFrame>
            <div className="flex-1 space-y-2 w-full">
              {modelChartData.map((m) => (
                <div key={m.name} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 font-mono">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                    {m.name}
                  </span>
                  <span className="font-semibold">{formatTokens(m.tokens)} tok</span>
                </div>
              ))}
            </div>
            </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Budget Limits Editor */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-primary" /> Budget & Token Limits Editor
            </CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant="yellow">80% Warning Alert</Badge>
              <Badge variant="red">100% Auto-Pause</Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Company Cap */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const usd = Number(companyBudgetDraft);
              const tok = Number(companyTokenDraft);
              if (!usd || !tok) return;
              void updateCompanyBudgets(usd, tok);
            }}
            className="rounded-xl border border-border p-4 space-y-3"
          >
            <p className="text-xs font-bold">Company Ceiling</p>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground" htmlFor="comp-usd">
                Monthly Spend Cap (USD)
              </label>
              <Input id="comp-usd" type="number" min={100} value={companyBudgetDraft} onChange={(e) => setCompanyBudgetDraft(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground" htmlFor="comp-tok">
                Daily Token Limit
              </label>
              <Input id="comp-tok" type="number" min={500000} step={250000} value={companyTokenDraft} onChange={(e) => setCompanyTokenDraft(e.target.value)} />
            </div>
            <Button type="submit" size="sm" className="w-full">
              Update Company Limits
            </Button>
          </form>

          {/* Department Cap */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cap = Number(deptCapDraft);
              if (!selectedDeptId || !cap) return;
              void updateDepartmentTokenLimit(selectedDeptId, cap);
            }}
            className="rounded-xl border border-border p-4 space-y-3"
          >
            <p className="text-xs font-bold">Department Ceiling</p>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground" htmlFor="sel-dept">
                Select Department
              </label>
              <Select
                id="sel-dept"
                className="w-full"
                value={selectedDeptId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedDeptId(nextId);
                  const d = departments.find((x) => x.id === nextId);
                  if (d) setDeptCapDraft(String(d.tokenLimit));
                }}
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({formatTokens(d.tokensUsed)}/{formatTokens(d.tokenLimit)})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground" htmlFor="dept-tok-edit">
                Daily Token Limit
              </label>
              <Input id="dept-tok-edit" type="number" min={100000} step={50000} value={deptCapDraft} onChange={(e) => setDeptCapDraft(e.target.value)} />
            </div>
            <Button type="submit" size="sm" className="w-full" disabled={departments.length === 0}>
              Update Department Limit
            </Button>
          </form>

          {/* Agent Cap */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cap = Number(agentCapDraft);
              if (!selectedAgentId || !cap) return;
              void updateAgentTokenLimit(selectedAgentId, cap);
            }}
            className="rounded-xl border border-border p-4 space-y-3"
          >
            <p className="text-xs font-bold">Agent Ceiling</p>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground" htmlFor="sel-ag">
                Select Agent
              </label>
              <Select
                id="sel-ag"
                className="w-full"
                value={selectedAgentId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedAgentId(nextId);
                  const a = agents.find((x) => x.id === nextId);
                  if (a) setAgentCapDraft(String(a.tokenLimit));
                }}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatTokens(a.tokensUsed)}/{formatTokens(a.tokenLimit)})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground" htmlFor="ag-tok-edit">
                Daily Token Limit
              </label>
              <Input id="ag-tok-edit" type="number" min={50000} step={25000} value={agentCapDraft} onChange={(e) => setAgentCapDraft(e.target.value)} />
            </div>
            <Button type="submit" size="sm" className="w-full" disabled={agents.length === 0}>
              Update Agent Limit
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Runtime & Efficiency Table */}
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle>Agent Efficiency Breakdown</CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Review token efficiency, runtime hours, and credential routing per active agent.
            </p>
          </div>
          <Badge variant="outline" className="text-[11px]">
            Showing {filteredAgents.length} of {agents.length} Agents
          </Badge>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-y border-border bg-muted/50 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Agent</th>
                <th className="px-4 py-3">Model</th>
                <th className="px-4 py-3">Credential Source</th>
                <th className="px-4 py-3">Runtime</th>
                <th className="px-4 py-3">Tasks Done</th>
                <th className="px-4 py-3">Tokens / Task</th>
                <th className="px-4 py-3">Cache Hit Rate</th>
                <th className="px-4 py-3">Daily Limit Usage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredAgents.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    No agents yet. Hire agents from the Create page to see efficiency metrics.
                  </td>
                </tr>
              )}
              {filteredAgents.map((a) => {
                const tokPerTask =
                  a.tasksCompleted && a.tokensUsed !== null ? Math.round(a.tokensUsed / a.tasksCompleted) : null;
                const pct = safePct(a.tokensUsed, a.tokenLimit);
                return (
                  <tr key={a.id} className="hover:bg-accent/30">
                    <td className="px-4 py-3">
                      <Link href={`/app/agents/${a.id}`} className="flex items-center gap-2.5 group">
                        <AgentAvatar initials={a.avatarInitials} color={a.avatarColor} status={a.status} size="sm" />
                        <span className="font-semibold group-hover:text-primary">{a.name}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">{a.model}</td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          a.credentialSource === "cli_session"
                            ? "blue"
                            : a.credentialSource === "api_key"
                            ? "purple"
                            : "outline"
                        }
                        className="text-[10px]"
                      >
                        {a.credentialSource === "cli_session"
                          ? "CLI Subscription"
                          : a.credentialSource === "api_key"
                          ? "BYOK API Key"
                          : "Auto Routed"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">{formatMetric(a.runtimeHours, "h", 1)}</td>
                    <td className="px-4 py-3 font-medium">{formatMetric(a.tasksCompleted)}</td>
                    <td className="px-4 py-3">{formatTokens(tokPerTask)}</td>
                    <td className="px-4 py-3">
                      {a.cacheHitRate === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <Badge variant={a.cacheHitRate >= 70 ? "green" : a.cacheHitRate >= 55 ? "yellow" : "red"}>
                          {a.cacheHitRate}%
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 w-48">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span>{formatTokens(a.tokensUsed)} / {formatTokens(a.tokenLimit)}</span>
                        <span className={pct >= 80 ? "font-semibold text-amber-600" : "text-muted-foreground"}>{pct}%</span>
                      </div>
                      <Progress value={pct} className="h-1.5" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
