"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { LayoutGrid, List, Plus, Search, Pause, Play, Square, AlertCircle } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Progress,
  Select,
} from "@/components/ui/primitives";
import { AgentAvatar, StatusBadge } from "@/components/ui/status-ui";
import { formatTokens, pct } from "@/lib/utils";
import type { AgentStatus, ModelId } from "@/lib/types";

export default function AgentsListPage() {
  const agents = useWorkspaceStore((s) => s.agents);
  const departments = useWorkspaceStore((s) => s.departments);
  const setAgentStatus = useWorkspaceStore((s) => s.setAgentStatus);

  const [view, setView] = useState<"table" | "cards">("cards");
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<AgentStatus | "all">("all");
  const [modelFilter, setModelFilter] = useState<ModelId | "all">("all");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (deptFilter !== "all" && a.departmentId !== deptFilter) return false;
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (modelFilter !== "all" && a.model !== modelFilter) return false;
      if (q && !`${a.name} ${a.role} ${a.currentTask}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [agents, search, deptFilter, statusFilter, modelFilter]);

  const deptName = (id: string) => departments.find((d) => d.id === id)?.name ?? "—";
  const modelOptions = useMemo(() => Array.from(new Set(agents.map((a) => a.model))).sort(), [agents]);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Agents Roster</h1>
          <p className="text-xs text-muted-foreground">
            {agents.length} AI software house workers · filter by department, status, or LLM model.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-card p-1">
            <button
              type="button"
              onClick={() => setView("cards")}
              aria-label="Card view"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                view === "cards" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" /> Cards
            </button>
            <button
              type="button"
              onClick={() => setView("table")}
              aria-label="Table view"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                view === "table" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <List className="h-3.5 w-3.5" /> Table
            </button>
          </div>
          <Link href="/app/create">
            <Button size="sm">
              <Plus className="h-4 w-4" /> Hire Agent
            </Button>
          </Link>
        </div>
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, role, task..."
              className="pl-9"
              aria-label="Search agents"
            />
          </div>
          <Select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} aria-label="Filter by department">
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as AgentStatus | "all")}
            aria-label="Filter by status"
          >
            <option value="all">All Statuses</option>
            <option value="working">Working (Green)</option>
            <option value="idle">Idle (Yellow)</option>
            <option value="stuck">Stuck (Red)</option>
            <option value="stopped">Stopped (Grey)</option>
          </Select>
          <Select
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value as ModelId | "all")}
            aria-label="Filter by model"
          >
            <option value="all">All Models</option>
            {modelOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      {agents.length === 0 ? (
        <EmptyState
          icon={<Plus className="h-5 w-5" />}
          title="No agents yet"
          description="Hire your first AI agent to start assigning tasks."
          action={
            <Link href="/app/create">
              <Button size="sm">
                <Plus className="h-4 w-4" /> Hire Agent
              </Button>
            </Link>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title="No matching agents"
          description="Try clearing one of your department, status, or model filters."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("");
                setDeptFilter("all");
                setStatusFilter("all");
                setModelFilter("all");
              }}
            >
              Reset Filters
            </Button>
          }
        />
      ) : view === "cards" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((ag) => {
            const usedPct = pct(ag.tokensUsed, ag.tokenLimit);
            return (
              <Card key={ag.id} className="flex flex-col justify-between p-4 transition-all hover:border-primary/40 hover:shadow-md">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/app/agents/${ag.id}`} className="flex items-center gap-3 min-w-0 group">
                      <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold group-hover:text-primary">{ag.name}</p>
                        <p className="truncate text-xs text-muted-foreground">{ag.role}</p>
                      </div>
                    </Link>
                    <StatusBadge status={ag.status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline">{deptName(ag.departmentId)}</Badge>
                    <Badge variant="secondary">{ag.level}</Badge>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {ag.model}
                    </Badge>
                    {ag.needsTraining && (
                      <Badge variant="yellow">
                        <AlertCircle className="h-3 w-3" /> Needs Training
                      </Badge>
                    )}
                  </div>

                  <p className="line-clamp-2 rounded-lg bg-muted/40 p-2.5 text-xs text-foreground/90">
                    {ag.currentTask || <span className="text-muted-foreground">No active task</span>}
                  </p>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span>Tokens today{ag.tokensUsed !== null ? ` (${usedPct}%)` : ""}</span>
                      <span>
                        {formatTokens(ag.tokensUsed)} / {formatTokens(ag.tokenLimit)}
                      </span>
                    </div>
                    <Progress value={usedPct} className="h-1.5" />
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
                  <span className="text-xs font-semibold">Brief Score: {ag.score === null ? "not evaluated" : `${ag.score}/100`}</span>
                  <div className="flex items-center gap-1.5">
                    {ag.status === "working" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAgentStatus(ag.id, "idle")}
                        title="Pause agent"
                        className="h-7 px-2 text-[11px]"
                      >
                        <Pause className="h-3 w-3" /> Pause
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAgentStatus(ag.id, "working")}
                        title="Resume agent"
                        className="h-7 px-2 text-[11px]"
                      >
                        <Play className="h-3 w-3" /> Resume
                      </Button>
                    )}
                    {ag.status !== "stopped" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setAgentStatus(ag.id, "stopped")}
                        title="Stop agent"
                        className="h-7 px-2 text-[11px] text-rose-600 hover:bg-rose-500/10"
                      >
                        <Square className="h-3 w-3" />
                      </Button>
                    )}
                    <Link href={`/app/agents/${ag.id}`}>
                      <Button size="sm" className="h-7 px-2.5 text-[11px]">
                        Profile
                      </Button>
                    </Link>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-border bg-muted/50 text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Agent</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Model</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Daily Tokens</th>
                  <th className="px-4 py-3 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((ag) => {
                  const usedPct = pct(ag.tokensUsed, ag.tokenLimit);
                  return (
                    <tr key={ag.id} className="hover:bg-accent/30">
                      <td className="px-4 py-3">
                        <Link href={`/app/agents/${ag.id}`} className="flex items-center gap-2.5 group">
                          <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} size="sm" />
                          <div>
                            <p className="font-semibold group-hover:text-primary">{ag.name}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {ag.role} · {ag.level}
                            </p>
                          </div>
                        </Link>
                      </td>
                      <td className="px-4 py-3">{deptName(ag.departmentId)}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={ag.status} />
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">{ag.model}</td>
                      <td className="px-4 py-3 font-semibold">{ag.score === null ? "—" : `${ag.score}/100`}</td>
                      <td className="px-4 py-3 w-44">
                        <div className="flex justify-between text-[11px] mb-1">
                          <span>{formatTokens(ag.tokensUsed)}</span>
                          <span className="text-muted-foreground">{ag.tokensUsed !== null ? `${usedPct}%` : "—"}</span>
                        </div>
                        <Progress value={usedPct} className="h-1.5" />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setAgentStatus(ag.id, ag.status === "working" ? "idle" : "working")}
                            className="h-7 px-2 text-[11px]"
                          >
                            {ag.status === "working" ? "Pause" : "Resume"}
                          </Button>
                          <Link href={`/app/agents/${ag.id}`}>
                            <Button size="sm" className="h-7 px-2.5 text-[11px]">
                              Open
                            </Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
