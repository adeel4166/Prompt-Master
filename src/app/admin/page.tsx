"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Users, DollarSign, HardDrive, Cpu, Bot, Activity, RefreshCw } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Progress } from "@/components/ui/primitives";
import { formatCurrency, formatTokens } from "@/lib/utils";

interface OverviewData {
  kpis: {
    totalWorkspaces: number;
    totalUsers: number;
    mrrUsd: number;
    storageUsedGb: number;
    storageAllocatedGb: number;
    activeSandboxes: number;
    connectedDiscordBots: number;
    tokens24h: number;
    tokens30d: number;
  };
  planBreakdown: { Free: number; Pro: number; Team: number };
  systemHealth: { mysql: string; redis: string; discordPool: string; docker: string };
}

export default function SuperAdminOverviewPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const res = await fetch("/api/admin/overview");
    if (res.ok) setData((await res.json()) as OverviewData);
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading || !data) {
    return <div className="p-6 text-xs text-muted-foreground">Loading platform telemetry...</div>;
  }

  const { kpis, planBreakdown, systemHealth } = data;
  const storagePct = Math.min(100, Math.round((kpis.storageUsedGb / Math.max(1, kpis.storageAllocatedGb)) * 100));

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Platform Overview</h1>
          <p className="text-xs text-muted-foreground">
            Real-time aggregated SaaS metrics across all registered companies (zero tenant private content).
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh Telemetry
        </Button>
      </div>

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Registered Companies</span>
            <Building2 className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">{kpis.totalWorkspaces}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Free: {planBreakdown.Free} · Pro: {planBreakdown.Pro} · Team: {planBreakdown.Team}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Platform Users</span>
            <Users className="h-4 w-4 text-indigo-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">{kpis.totalUsers}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Verified accounts in MySQL</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Monthly Recurring Revenue</span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {formatCurrency(kpis.mrrUsd)}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">Active paid subscriptions</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Active Sandboxes &amp; Bots</span>
            <Cpu className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold">
            {kpis.activeSandboxes} <span className="text-sm font-normal text-muted-foreground">sandboxes</span>
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {kpis.connectedDiscordBots} connected Discord bots
          </p>
        </Card>
      </div>

      {/* Storage, Token Volume & System Health */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <HardDrive className="h-4 w-4 text-teal-500" /> Global Storage Allocation
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Used across all tenants</span>
              <span className="font-bold">
                {kpis.storageUsedGb} GB / {kpis.storageAllocatedGb} GB
              </span>
            </div>
            <Progress value={storagePct} />
            <p className="text-[11px] text-muted-foreground">
              {storagePct}% of total provisioned tenant quota utilized.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Bot className="h-4 w-4 text-violet-500" /> Global Token Volume
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex justify-between rounded-lg bg-muted/40 px-3 py-2">
              <span className="text-muted-foreground">Last 24 Hours</span>
              <span className="font-bold">{formatTokens(kpis.tokens24h)} tok</span>
            </div>
            <div className="flex justify-between rounded-lg bg-muted/40 px-3 py-2">
              <span className="text-muted-foreground">Last 30 Days</span>
              <span className="font-bold">{formatTokens(kpis.tokens30d)} tok</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Activity className="h-4 w-4 text-emerald-500" /> System Health
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {Object.entries(systemHealth).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-1.5">
                <span className="capitalize font-medium">{k}</span>
                <Badge variant={v === "healthy" || v === "active" || v === "docker" ? "green" : "yellow"}>
                  {v}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Quick Admin Actions */}
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/workspaces"><Button size="sm">Manage Workspaces</Button></Link>
        <Link href="/admin/users"><Button size="sm" variant="outline">Manage Users</Button></Link>
        <Link href="/admin/billing"><Button size="sm" variant="outline">Configure Plans</Button></Link>
        <Link href="/admin/infrastructure"><Button size="sm" variant="outline">Monitor Sandboxes</Button></Link>
        <Link href="/admin/system"><Button size="sm" variant="destructive">Global Kill Switch &amp; Flags</Button></Link>
      </div>
    </div>
  );
}
