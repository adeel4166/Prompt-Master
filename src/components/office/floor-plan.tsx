"use client";

import React from "react";
import Link from "next/link";
import { Pause, Play, Monitor, ArrowUpRight, AlertCircle } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { AgentAvatar, HealthBadge, StatusDot } from "@/components/ui/status-ui";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { cn, formatTokens } from "@/lib/utils";

const ROOM_ACCENTS: Record<string, string> = {
  emerald: "border-emerald-500/30 bg-emerald-500/[0.03]",
  rose: "border-rose-500/30 bg-rose-500/[0.03]",
  amber: "border-amber-500/30 bg-amber-500/[0.03]",
  violet: "border-violet-500/30 bg-violet-500/[0.03]",
  indigo: "border-indigo-500/30 bg-indigo-500/[0.03]",
  cyan: "border-cyan-500/30 bg-cyan-500/[0.03]",
  teal: "border-teal-500/30 bg-teal-500/[0.03]",
};

export function OfficeFloorPlan() {
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const toggleDepartmentPause = useWorkspaceStore((s) => s.toggleDepartmentPause);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Monitor className="h-4 w-4 text-primary" />
          <span>
            Live Virtual Floor Plan — click any desk to open the agent&apos;s profile, or click a room title to inspect the department.
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1.5">
            <StatusDot status="working" /> Working
          </span>
          <span className="flex items-center gap-1.5">
            <StatusDot status="idle" /> Idle
          </span>
          <span className="flex items-center gap-1.5">
            <StatusDot status="stuck" /> Stuck
          </span>
          <span className="flex items-center gap-1.5">
            <StatusDot status="stopped" /> Stopped
          </span>
        </div>
      </div>

      {departments.length === 0 && (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-xs text-muted-foreground">
          No departments yet.{" "}
          <Link href="/app/departments" className="font-medium text-primary hover:underline">
            Create your first department
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {departments.map((dept) => {
          const roomAgents = agents.filter((a) => a.departmentId === dept.id);
          const workingCount = roomAgents.filter((a) => a.status === "working").length;
          const stuckCount = roomAgents.filter((a) => a.status === "stuck").length;
          const accent = ROOM_ACCENTS[dept.roomColor] ?? "border-border bg-card";

          return (
            <Card key={dept.id} className={cn("overflow-hidden border-2", accent)}>
              {/* Room Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-card/80 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Link
                    href={`/app/departments/${dept.id}`}
                    className="group inline-flex items-center gap-1 text-sm font-bold hover:text-primary"
                  >
                    {dept.name} Room
                    <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary" />
                  </Link>
                  <HealthBadge health={dept.health} />
                  {dept.paused && <Badge variant="grey">Paused</Badge>}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {workingCount}/{roomAgents.length} busy · {formatTokens(dept.tokensUsed)}/{formatTokens(dept.tokenLimit)}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void toggleDepartmentPause(dept.id)}
                    aria-label={`${dept.paused ? "Resume" : "Pause"} ${dept.name} department`}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    {dept.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                    {dept.paused ? "Resume" : "Pause"}
                  </Button>
                </div>
              </div>

              {/* Virtual Desks Grid */}
              <div className="p-4">
                {roomAgents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                    No agents assigned to this room yet.{" "}
                    <Link href="/app/create" className="font-medium text-primary hover:underline">
                      Hire an agent
                    </Link>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {roomAgents.map((agent, idx) => (
                      <Link
                        key={agent.id}
                        href={`/app/agents/${agent.id}`}
                        className={cn(
                          "group relative flex flex-col justify-between rounded-xl border bg-card p-3 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md",
                          agent.status === "stuck"
                            ? "border-rose-500/50 bg-rose-500/[0.03]"
                            : agent.status === "stopped"
                            ? "opacity-75"
                            : "border-border"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <AgentAvatar
                              initials={agent.avatarInitials}
                              color={agent.avatarColor}
                              status={agent.status}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold group-hover:text-primary">{agent.name}</p>
                              <p className="truncate text-[10px] text-muted-foreground">{agent.role}</p>
                            </div>
                          </div>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                            D-{idx + 1}
                          </span>
                        </div>

                        {/* Desk monitor bar */}
                        <div className="mt-2.5 rounded-lg bg-muted/60 px-2.5 py-2">
                          <p className="line-clamp-2 text-[11px] leading-snug text-foreground/90">
                            {agent.currentTask || <span className="text-muted-foreground">No task in progress</span>}
                          </p>
                        </div>

                        <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                          <span className="font-mono">{agent.model}</span>
                          {agent.needsTraining ? (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
                              <AlertCircle className="h-3 w-3" /> Train
                            </span>
                          ) : (
                            <span>Score {agent.score ?? "—"}</span>
                          )}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}

                {stuckCount > 0 && (
                  <div className="mt-3 flex items-center justify-between rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300">
                    <span>{stuckCount} desk(s) flagged STUCK in {dept.name}</span>
                    <Link href="/app/alerts" className="font-semibold underline">
                      Inspect blocker
                    </Link>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
