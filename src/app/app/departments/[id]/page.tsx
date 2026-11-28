"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Pause, Play, Bot, FolderKanban, Sliders } from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Progress } from "@/components/ui/primitives";
import { ChartFrame } from "@/components/ui/chart-frame";
import { AgentAvatar, HealthBadge, StatusBadge } from "@/components/ui/status-ui";
import { formatCurrency, formatTokens, pct } from "@/lib/utils";

export default function DepartmentDetailPage() {
  const params = useParams<{ id: string }>();
  const dept = useWorkspaceStore((s) => s.departments.find((d) => d.id === params.id));
  const allAgents = useWorkspaceStore((s) => s.agents);
  const allProjects = useWorkspaceStore((s) => s.projects);
  const agents = useMemo(() => allAgents.filter((a) => a.departmentId === params.id), [allAgents, params.id]);
  const projects = useMemo(
    () => allProjects.filter((p) => p.departmentIds.includes(params.id)),
    [allProjects, params.id]
  );
  const toggleDepartmentPause = useWorkspaceStore((s) => s.toggleDepartmentPause);
  const updateDepartmentTokenLimit = useWorkspaceStore((s) => s.updateDepartmentTokenLimit);

  const [limitDraft, setLimitDraft] = useState(dept ? String(dept.tokenLimit) : "");

  if (!dept) {
    return (
      <div className="space-y-4">
        <Link href="/app/departments" className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Departments
        </Link>
        <Card className="p-8 text-center text-sm text-muted-foreground">Department not found.</Card>
      </div>
    );
  }

  const tokenPct = pct(dept.tokensUsed, dept.tokenLimit);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Link href="/app/departments" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
            <ArrowLeft className="h-3.5 w-3.5" /> Departments
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">{dept.name} Department</h1>
            <HealthBadge health={dept.health} />
            {dept.paused && <Badge variant="grey">Paused</Badge>}
          </div>
          <p className="max-w-2xl text-xs text-muted-foreground">{dept.purpose}</p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void toggleDepartmentPause(dept.id)}>
            {dept.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {dept.paused ? "Resume Department" : "Pause Department"}
          </Button>
          <Link href="/app/create">
            <Button size="sm">
              <Bot className="h-3.5 w-3.5" /> Hire into {dept.name}
            </Button>
          </Link>
        </div>
      </div>

      {/* Metrics & Performance Chart */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>7-Day Performance Score & Output</CardTitle>
          </CardHeader>
          <CardContent>
            {dept.performanceHistory.length === 0 ? (
              <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-border px-6 text-center text-xs text-muted-foreground">
                No daily performance history has been recorded for this department yet.
              </div>
            ) : (
            <ChartFrame className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dept.performanceHistory}>
                  <defs>
                    <linearGradient id="deptScore" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                  <YAxis domain={[50, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "hsl(var(--card))",
                      borderColor: "hsl(var(--border))",
                      borderRadius: "10px",
                      fontSize: "12px",
                    }}
                  />
                  <Area type="monotone" dataKey="score" stroke="#3b82f6" strokeWidth={2} fill="url(#deptScore)" name="Brief Score" />
                </AreaChart>
              </ResponsiveContainer>
            </ChartFrame>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-primary" /> Token Ceiling & Spend
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Today&apos;s Tokens</span>
                <span className="font-semibold">
                  {formatTokens(dept.tokensUsed)} / {formatTokens(dept.tokenLimit)}
                  {dept.tokensUsed !== null ? ` (${tokenPct}%)` : ""}
                </span>
              </div>
              <Progress value={tokenPct} />
            </div>

            <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Month-to-date spend</span>
                <span className="font-semibold">{formatCurrency(dept.spentUsd)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Monthly budget</span>
                <span className="font-semibold">{formatCurrency(dept.monthlyBudgetUsd)}</span>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = Number(limitDraft);
                if (parsed >= 100_000) void updateDepartmentTokenLimit(dept.id, parsed);
              }}
              className="space-y-2 border-t border-border pt-3"
            >
              <label className="text-xs font-medium" htmlFor="dept-cap">
                Adjust Daily Token Cap
              </label>
              <div className="flex gap-2">
                <Input
                  id="dept-cap"
                  type="number"
                  min={100000}
                  step={50000}
                  value={limitDraft}
                  onChange={(e) => setLimitDraft(e.target.value)}
                />
                <Button type="submit" size="sm">
                  Save
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">80% warning · 100% auto-pause enforced.</p>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Agents in this department */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle>Assigned Agents ({agents.length})</CardTitle>
          <Link href="/app/agents" className="text-xs font-medium text-primary hover:underline">
            View all agents →
          </Link>
        </CardHeader>
        <CardContent>
          {agents.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">No agents assigned to this department yet.</p>
          )}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {agents.map((ag) => (
              <Link
                key={ag.id}
                href={`/app/agents/${ag.id}`}
                className="flex flex-col justify-between rounded-xl border border-border p-3.5 hover:border-primary/40 hover:bg-accent/30 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold">{ag.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{ag.role}</p>
                    </div>
                  </div>
                  <StatusBadge status={ag.status} />
                </div>
                <p className="mt-2.5 line-clamp-2 text-[11px] text-muted-foreground">{ag.currentTask || "No task in progress"}</p>
                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="font-mono">{ag.model}</span>
                  <span>
                    {formatTokens(ag.tokensUsed)} / {formatTokens(ag.tokenLimit)}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Projects */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FolderKanban className="h-4 w-4 text-violet-500" /> Active Projects ({projects.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {projects.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground md:col-span-2">No projects linked to this department.</p>
          )}
          {projects.map((p) => (
            <Link
              key={p.id}
              href={`/app/projects?project=${p.id}`}
              className="rounded-xl border border-border p-4 hover:border-primary/40 transition-colors space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">{p.name}</span>
                <Badge variant={p.status === "active" ? "green" : p.status === "blocked" ? "red" : "secondary"}>
                  {p.status}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">{p.description}</p>
              {p.progress === null ? (
                <p className="text-[11px] text-muted-foreground">No tasks yet</p>
              ) : (
                <Progress value={p.progress} className="h-1.5" />
              )}
            </Link>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
