"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  GitBranch,
  GitPullRequest,
  CheckCircle2,
  XCircle,
  GripVertical,
  ArrowRight,
  ShieldCheck,
  Code2,
  FlaskConical,
  Play,
  RefreshCw,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Progress } from "@/components/ui/primitives";
import { AgentAvatar } from "@/components/ui/status-ui";
import { formatRelativeTime } from "@/lib/utils";
import type { KanbanColumn } from "@/lib/types";

const COLUMNS: { id: KanbanColumn; title: string; dot: string }[] = [
  { id: "backlog", title: "Backlog", dot: "bg-slate-400" },
  { id: "in_progress", title: "In Progress", dot: "bg-blue-500" },
  { id: "in_review", title: "In Review", dot: "bg-amber-500" },
  { id: "done", title: "Done", dot: "bg-emerald-500" },
];

function ProjectsContent() {
  const searchParams = useSearchParams();
  const projects = useWorkspaceStore((s) => s.projects);
  const kanbanTasks = useWorkspaceStore((s) => s.kanbanTasks);
  const agents = useWorkspaceStore((s) => s.agents);
  const moveKanbanTask = useWorkspaceStore((s) => s.moveKanbanTask);
  const dispatchTaskToSandbox = useWorkspaceStore((s) => s.dispatchTaskToSandbox);
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);

  const paramProj = searchParams.get("project");
  const [activeProjectId, setActiveProjectId] = useState<string>(paramProj ?? projects[0]?.id ?? "");
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<KanbanColumn | null>(null);

  useEffect(() => {
    if (paramProj && projects.some((p) => p.id === paramProj)) {
      setActiveProjectId(paramProj);
    }
  }, [paramProj, projects]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const projectTasks = useMemo(
    () => kanbanTasks.filter((t) => t.projectId === activeProject?.id),
    [kanbanTasks, activeProject]
  );

  const assignedAgentIds = Array.from(new Set(projectTasks.map((t) => t.assigneeAgentId).filter(Boolean)));
  // Real PRs opened by the worker pipeline (tasks carrying a PR number / URL).
  const projectPrTasks = projectTasks.filter((t) => t.prNumber || t.prUrl);

  const gateCard = (passed: boolean) =>
    passed ? "border-emerald-500/25 bg-emerald-500/[0.05]" : "border-rose-500/30 bg-rose-500/[0.06]";
  const gateIcon = (passed: boolean) =>
    passed ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-rose-500" />;

  const handleDrop = (col: KanbanColumn) => {
    if (dragTaskId) {
      void moveKanbanTask(dragTaskId, col);
    }
    setDragTaskId(null);
    setDragOverCol(null);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Projects & Kanban Board</h1>
          <p className="text-xs text-muted-foreground">
            Drag and drop tasks across columns, dispatch the 3-agent sandbox pipeline, and monitor automated quality gates.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void refreshWorkspaceLive()}>
          <RefreshCw className="h-3.5 w-3.5" /> Sync Worker State
        </Button>
      </div>

      {projects.length === 0 && (
        <Card className="p-10 text-center">
          <p className="text-sm font-semibold">No projects yet</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Connect GitHub and create a project to start dispatching tasks to agents.
          </p>
        </Card>
      )}

      {/* Project Selector Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {projects.map((p) => {
          const selected = p.id === activeProject?.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setActiveProjectId(p.id)}
              className={`rounded-xl border p-4 text-left transition-all ${
                selected
                  ? "border-primary bg-primary/[0.05] shadow-sm ring-1 ring-primary/30"
                  : "border-border bg-card hover:border-primary/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold">{p.name}</span>
                <Badge variant={p.status === "active" ? "green" : p.status === "blocked" ? "red" : "secondary"}>
                  {p.status}
                </Badge>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{p.description}</p>
              <div className="mt-3 space-y-1">
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span className="font-mono">{p.repo}</span>
                  <span>{p.progress === null ? "No tasks yet" : `${p.progress}%`}</span>
                </div>
                <Progress value={p.progress ?? 0} className="h-1.5" />
              </div>
            </button>
          );
        })}
      </div>

      {activeProject && (
        <>
          {/* Project Detail Strip: Repo, Quality Gates, Assigned Agents */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <GitBranch className="h-4 w-4 text-primary" /> {activeProject.repo}
                  </CardTitle>
                  <Badge variant="outline" className="font-mono">
                    branch: {activeProject.branch}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Quality Gates */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-xs">
                  <div
                    className={`rounded-xl border p-3 ${
                      activeProject.qualityGates.tests.passed
                        ? "border-emerald-500/25 bg-emerald-500/[0.05]"
                        : "border-rose-500/30 bg-rose-500/[0.06]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1.5">
                        <FlaskConical className="h-3.5 w-3.5" /> Tests
                      </span>
                      {activeProject.qualityGates.tests.passed ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-500" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{activeProject.qualityGates.tests.summary}</p>
                  </div>

                  <div className={`rounded-xl border p-3 ${gateCard(activeProject.qualityGates.lint.passed)}`}>
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1.5">
                        <Code2 className="h-3.5 w-3.5" /> Lint & Types
                      </span>
                      {gateIcon(activeProject.qualityGates.lint.passed)}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{activeProject.qualityGates.lint.summary}</p>
                  </div>

                  <div className={`rounded-xl border p-3 ${gateCard(activeProject.qualityGates.security.passed)}`}>
                    <div className="flex items-center justify-between font-semibold">
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5" /> Security
                      </span>
                      {gateIcon(activeProject.qualityGates.security.passed)}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{activeProject.qualityGates.security.summary}</p>
                  </div>
                </div>

                {/* Pull Requests */}
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Pull Requests ({projectPrTasks.length})
                  </p>
                  {projectPrTasks.length === 0 && (
                    <p className="text-xs text-muted-foreground">No pull requests opened by agents for this project yet.</p>
                  )}
                  {projectPrTasks.map((t) => {
                    const author = agents.find((a) => a.id === t.assigneeAgentId);
                    const gate = t.qualityGateStatus?.overall;
                    return (
                      <div
                        key={t.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <GitPullRequest className="h-4 w-4 text-primary shrink-0" />
                          <div className="min-w-0">
                            <p className="truncate font-semibold">
                              {t.prUrl ? (
                                <a href={t.prUrl} target="_blank" rel="noreferrer" className="hover:text-primary hover:underline">
                                  {t.prNumber ? `#${t.prNumber} ` : ""}
                                  {t.title}
                                </a>
                              ) : (
                                <>
                                  {t.prNumber ? `#${t.prNumber} ` : ""}
                                  {t.title}
                                </>
                              )}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {author?.name ?? "Unassigned"}
                              {t.branchName ? (
                                <>
                                  {" "}· <span className="font-mono">{t.branchName}</span>
                                </>
                              ) : null}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {gate && (
                            <Badge variant={gate === "passed" ? "green" : gate === "failed" ? "red" : "yellow"}>
                              Gates {gate}
                            </Badge>
                          )}
                          <Badge variant={t.column === "done" ? "purple" : "green"}>{t.column.replace("_", " ")}</Badge>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            {/* Who works on what */}
            <Card>
              <CardHeader>
                <CardTitle>Agents on {activeProject.name}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {assignedAgentIds.length === 0 && (
                  <p className="text-xs text-muted-foreground">No agents assigned to tasks in this project yet.</p>
                )}
                {assignedAgentIds.map((aid) => {
                  const ag = agents.find((a) => a.id === aid);
                  if (!ag) return null;
                  return (
                    <Link
                      key={aid}
                      href={`/app/agents/${ag.id}`}
                      className="flex items-start gap-2.5 rounded-xl border border-border p-3 hover:border-primary/40 transition-colors"
                    >
                      <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">{ag.name}</p>
                        <p className="line-clamp-2 text-[11px] text-muted-foreground">{ag.currentTask || "No task in progress"}</p>
                      </div>
                    </Link>
                  );
                })}
              </CardContent>
            </Card>
          </div>

          {/* Drag & Drop Kanban Board */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Kanban Board — Drag cards or use quick move</h2>
              <span className="text-xs text-muted-foreground">{projectTasks.length} tasks in this project</span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {COLUMNS.map((col, colIdx) => {
                const colTasks = projectTasks.filter((t) => t.column === col.id);
                const nextCol = COLUMNS[(colIdx + 1) % COLUMNS.length];

                return (
                  <div
                    key={col.id}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverCol(col.id);
                    }}
                    onDragLeave={() => setDragOverCol(null)}
                    onDrop={() => handleDrop(col.id)}
                    className={`flex min-h-[340px] flex-col rounded-2xl border p-3 transition-colors ${
                      dragOverCol === col.id
                        ? "border-primary bg-primary/[0.06]"
                        : "border-border bg-muted/30"
                    }`}
                  >
                    <div className="mb-3 flex items-center justify-between px-1">
                      <span className="flex items-center gap-2 text-xs font-bold">
                        <span className={`h-2 w-2 rounded-full ${col.dot}`} />
                        {col.title}
                      </span>
                      <Badge variant="secondary">{colTasks.length}</Badge>
                    </div>

                    <div className="flex-1 space-y-2.5">
                      {colTasks.map((task) => {
                        const assignee = agents.find((a) => a.id === task.assigneeAgentId);
                        return (
                          <div
                            key={task.id}
                            draggable
                            onDragStart={() => setDragTaskId(task.id)}
                            onDragEnd={() => {
                              setDragTaskId(null);
                              setDragOverCol(null);
                            }}
                            className="cursor-grab active:cursor-grabbing rounded-xl border border-border bg-card p-3 shadow-sm hover:border-primary/40 transition-all space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-xs font-semibold leading-snug">{task.title}</span>
                              <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-relaxed">{task.description}</p>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-1.5">
                                {assignee && (
                                  <Link href={`/app/agents/${assignee.id}`} title={assignee.name}>
                                    <AgentAvatar
                                      initials={assignee.avatarInitials}
                                      color={assignee.avatarColor}
                                      status={assignee.status}
                                      size="sm"
                                    />
                                  </Link>
                                )}
                                <Badge
                                  variant={
                                    task.priority === "critical"
                                      ? "red"
                                      : task.priority === "high"
                                      ? "yellow"
                                      : "secondary"
                                  }
                                >
                                  {task.priority}
                                </Badge>
                                {task.prNumber && (
                                  <Badge variant="outline" className="font-mono text-[10px]">
                                    PR #{task.prNumber}
                                  </Badge>
                                )}
                                {task.branchName && (
                                  <Badge variant="secondary" className="font-mono text-[10px]">
                                    {task.branchName}
                                  </Badge>
                                )}
                              </div>

                              <div className="flex items-center gap-1">
                                {task.column !== "done" && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={dispatchingId === task.id}
                                    onClick={async () => {
                                      setDispatchingId(task.id);
                                      await dispatchTaskToSandbox(task.id);
                                      setDispatchingId(null);
                                    }}
                                    title="Run Developer -> QA -> Reviewer pipeline in ephemeral sandbox"
                                    className="h-6 px-1.5 text-[10px]"
                                  >
                                    <Play className="h-3 w-3" />
                                    {dispatchingId === task.id ? "Queued..." : "Run Sandbox"}
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void moveKanbanTask(task.id, nextCol.id)}
                                  title={`Move to ${nextCol.title}`}
                                  className="h-6 px-1.5 text-[10px] text-primary"
                                >
                                  {nextCol.title} <ArrowRight className="h-3 w-3" />
                                </Button>
                              </div>
                            </div>
                            {task.qualityGateStatus && (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                <Badge variant={task.qualityGateStatus.lint.passed ? "green" : "red"} className="text-[9px]">
                                  Lint {task.qualityGateStatus.lint.passed ? "✓" : "✗"}
                                </Badge>
                                <Badge variant={task.qualityGateStatus.typecheck.passed ? "green" : "red"} className="text-[9px]">
                                  Types {task.qualityGateStatus.typecheck.passed ? "✓" : "✗"}
                                </Badge>
                                <Badge variant={task.qualityGateStatus.test.passed ? "green" : "red"} className="text-[9px]">
                                  Tests {task.qualityGateStatus.test.passed ? "✓" : "✗"}
                                </Badge>
                                {task.evidenceIds && task.evidenceIds.length > 0 && (
                                  <span className="text-[10px] font-mono text-muted-foreground">
                                    {task.evidenceIds.length} evidence
                                  </span>
                                )}
                              </div>
                            )}
                            <p className="text-[10px] text-muted-foreground">Updated {formatRelativeTime(task.updatedAt)}</p>
                          </div>
                        );
                      })}
                      {colTasks.length === 0 && (
                        <div className="flex h-24 items-center justify-center rounded-xl border border-dashed border-border text-[11px] text-muted-foreground">
                          Drop task here
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-muted-foreground">Loading projects...</div>}>
      <ProjectsContent />
    </Suspense>
  );
}
