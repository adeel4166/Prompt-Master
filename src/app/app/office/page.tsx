"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  LayoutGrid,
  Map,
  Building2,
  Bot,
  FolderKanban,
  ShieldCheck,
  BarChart3,
  HeartPulse,
  GraduationCap,
  AlertTriangle,
  Activity,
  Plug,
  HardDrive,
  HelpCircle,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { copy } from "@/lib/i18n";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Progress,
} from "@/components/ui/primitives";
import { HealthBadge, StatusDot } from "@/components/ui/status-ui";
import { OfficeFloorPlan } from "@/components/office/floor-plan";
import { formatCurrency, formatRelativeTime, formatTokens, pct } from "@/lib/utils";

export default function OfficeHomePage() {
  const company = useWorkspaceStore((s) => s.company);
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const projects = useWorkspaceStore((s) => s.projects);
  const approvals = useWorkspaceStore((s) => s.approvals);
  const training = useWorkspaceStore((s) => s.trainingRequests);
  const alerts = useWorkspaceStore((s) => s.alerts);
  const activity = useWorkspaceStore((s) => s.activity);
  const connectors = useWorkspaceStore((s) => s.connectors);
  const questions = useWorkspaceStore((s) => s.questions);
  const sandboxRuns = useWorkspaceStore((s) => s.sandboxRuns);

  const [viewMode, setViewMode] = useState<"cards" | "floorplan">("cards");

  const workingCount = agents.filter((a) => a.status === "working").length;
  const idleCount = agents.filter((a) => a.status === "idle").length;
  const stuckCount = agents.filter((a) => a.status === "stuck").length;
  const stoppedCount = agents.filter((a) => a.status === "stopped").length;

  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const redApprovals = pendingApprovals.filter((a) => a.risk === "red").length;
  const openQuestions = questions.filter((q) => q.status === "open").length;
  const needsTrainingCount = agents.filter((a) => a.needsTraining).length;
  const healthyAgentsCount = agents.length - needsTrainingCount;
  const runningTraining = training.filter((t) => t.status === "running").length;
  const pendingTraining = training.filter((t) => t.status === "pending").length;
  const activeAlerts = alerts.filter((a) => !a.resolved);

  const todayTokenPct = pct(company.todayTokens, company.todayTokenLimit);
  // Per-agent cost is null when the usage log window doesn't cover today — show "—" rather than $0.
  const reportedCosts = agents.map((a) => a.costTodayUsd).filter((c): c is number => c !== null);
  const todayCost = agents.length > 0 && reportedCosts.length === agents.length ? reportedCosts.reduce((s, c) => s + c, 0) : agents.length === 0 ? 0 : null;
  const emptyLine = (text: string) => <p className="py-4 text-center text-xs text-muted-foreground">{text}</p>;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Page Header & View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Virtual Office</h1>
          <p className="text-xs text-muted-foreground">
            Live headquarters of <span className="font-medium text-foreground">{company.name}</span> —{" "}
            {workingCount} agents actively working across {departments.length} departments.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-card p-1 shadow-sm" role="tablist" aria-label="Office view mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "cards"}
              onClick={() => setViewMode("cards")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                viewMode === "cards" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              {copy.office.cardsView}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "floorplan"}
              onClick={() => setViewMode("floorplan")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                viewMode === "floorplan" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Map className="h-3.5 w-3.5" />
              {copy.office.floorPlanView}
            </button>
          </div>

          <Link href="/app/create">
            <Button size="sm">
              <Bot className="h-3.5 w-3.5" />
              Hire Agent
            </Button>
          </Link>
        </div>
      </div>

      {/* 1. Stats Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Link href="/app/agents" className="group">
          <Card className="p-4 transition-colors group-hover:border-primary/40">
            <p className="text-[11px] font-medium text-muted-foreground">Active Agents</p>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold">{workingCount}</span>
              <span className="text-[11px] text-muted-foreground">of {agents.length} total</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-[11px]">
              <span className="text-emerald-600 dark:text-emerald-400">{workingCount} working</span>
              <span className="text-rose-600 dark:text-rose-400">{stuckCount} stuck</span>
            </div>
          </Card>
        </Link>

        <Link href="/app/approvals" className="group">
          <Card className="p-4 transition-colors group-hover:border-primary/40">
            <p className="text-[11px] font-medium text-muted-foreground">Pending Approvals</p>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold">{pendingApprovals.length}</span>
              {redApprovals > 0 && <Badge variant="red">{redApprovals} Red 2FA</Badge>}
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">72h SLA window enforced</p>
          </Card>
        </Link>

        <Link href="/app/usage" className="group">
          <Card className="p-4 transition-colors group-hover:border-primary/40">
            <p className="text-[11px] font-medium text-muted-foreground">Today&apos;s AI Spend</p>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold">{formatCurrency(todayCost)}</span>
              <span className="text-[11px] text-muted-foreground">{formatTokens(company.todayTokens)} tok</span>
            </div>
            <Progress value={todayTokenPct} className="mt-2.5 h-1.5" />
          </Card>
        </Link>

        <Link href="/app/questions" className="group">
          <Card className="p-4 transition-colors group-hover:border-primary/40">
            <p className="text-[11px] font-medium text-muted-foreground">Human Inbox Questions</p>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold">{openQuestions}</span>
              <Badge variant={openQuestions > 0 ? "yellow" : "green"}>
                <HelpCircle className="h-3 w-3" /> {openQuestions > 0 ? "Needs Answer" : "All Clear"}
              </Badge>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">Unblocks waiting agents immediately</p>
          </Card>
        </Link>
      </div>

      {/* 3. Cards View vs Floor-plan View */}
      {viewMode === "floorplan" ? (
        <OfficeFloorPlan />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {/* Card 1: Departments */}
          <Link href="/app/departments" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-primary" /> Departments
                </CardTitle>
                <Badge variant="secondary">{departments.length} rooms</Badge>
              </CardHeader>
              <CardContent className="space-y-2">
                {departments.length === 0 && emptyLine("No departments yet — create one to open a room.")}
                {departments.map((d) => (
                  <div key={d.id} className="flex items-center justify-between rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
                    <span className="font-medium">{d.name}</span>
                    <HealthBadge health={d.health} />
                  </div>
                ))}
              </CardContent>
            </Card>
          </Link>

          {/* Card 2: Agents */}
          <Link href="/app/agents" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-primary" /> Agents
                </CardTitle>
                <Badge variant="secondary">{agents.length} hired</Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center justify-between rounded-lg bg-emerald-500/10 px-3 py-2">
                    <span className="flex items-center gap-1.5 font-medium"><StatusDot status="working" /> Working</span>
                    <span className="font-bold">{workingCount}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-amber-500/10 px-3 py-2">
                    <span className="flex items-center gap-1.5 font-medium"><StatusDot status="idle" /> Idle</span>
                    <span className="font-bold">{idleCount}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-rose-500/10 px-3 py-2">
                    <span className="flex items-center gap-1.5 font-medium"><StatusDot status="stuck" /> Stuck</span>
                    <span className="font-bold">{stuckCount}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-slate-500/10 px-3 py-2">
                    <span className="flex items-center gap-1.5 font-medium"><StatusDot status="stopped" /> Stopped</span>
                    <span className="font-bold">{stoppedCount}</span>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">Click to filter roster, inspect briefs, or pause workers.</p>
              </CardContent>
            </Card>
          </Link>

          {/* Card 3: Projects */}
          <Link href="/app/projects" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-violet-500" /> Projects
                </CardTitle>
                <Badge variant="secondary">{projects.length} repos</Badge>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {projects.length === 0 && emptyLine("No projects yet.")}
                {projects.map((p) => (
                  <div key={p.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium">{p.name}</span>
                      <Badge variant={p.status === "active" ? "green" : p.status === "blocked" ? "red" : "secondary"}>
                        {p.status}
                      </Badge>
                    </div>
                    {p.progress === null ? (
                      <p className="text-[11px] text-muted-foreground">No tasks yet</p>
                    ) : (
                      <Progress value={p.progress} className="h-1.5" />
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </Link>

          {/* Card 4: Approvals */}
          <Link href="/app/approvals" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-rose-500" /> Approvals Inbox
                </CardTitle>
                <Badge variant={pendingApprovals.length > 0 ? "red" : "green"}>
                  {pendingApprovals.length} pending
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2">
                {pendingApprovals.slice(0, 3).map((apr) => (
                  <div key={apr.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 px-2.5 py-2 text-xs">
                    <span className="truncate font-medium">{apr.title}</span>
                    <Badge variant={apr.risk}>{apr.risk}</Badge>
                  </div>
                ))}
                {pendingApprovals.length === 0 && (
                  <p className="py-4 text-center text-xs text-muted-foreground">All approvals cleared!</p>
                )}
              </CardContent>
            </Card>
          </Link>

          {/* Card 5: AI Usage */}
          <Link href="/app/usage" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-blue-500" /> AI Usage & Budget
                </CardTitle>
                <Badge variant={todayTokenPct >= 80 ? "yellow" : "green"}>{todayTokenPct}% daily</Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <div>
                    <p className="text-xl font-bold">{formatTokens(company.todayTokens)}</p>
                    <p className="text-[11px] text-muted-foreground">of {formatTokens(company.todayTokenLimit)} daily cap</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold">{formatCurrency(todayCost)} today</p>
                    <p className="text-[11px] text-muted-foreground">{formatCurrency(company.monthToDateUsd)} MTD</p>
                  </div>
                </div>
                <Progress value={todayTokenPct} />
                <p className="text-[11px] text-muted-foreground">80% warning · 100% auto-pause active</p>
              </CardContent>
            </Card>
          </Link>

          {/* Card 6: Agent Health / HR */}
          <Link href="/app/hr" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <HeartPulse className="h-4 w-4 text-emerald-500" /> Agent Health (HR)
                </CardTitle>
                <Badge variant={needsTrainingCount > 0 ? "yellow" : "green"}>
                  {needsTrainingCount} need training
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{healthyAgentsCount} meeting brief KPIs</span>
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">{needsTrainingCount} flagged</span>
                </div>
                <Progress value={pct(healthyAgentsCount, agents.length)} barClassName="bg-emerald-500" />
                <p className="text-[11px] text-muted-foreground">
                  HR Evaluator continuously grades every agent against its brief & recommends prompt rules.
                </p>
              </CardContent>
            </Card>
          </Link>

          {/* Card 7: Training */}
          <Link href="/app/training" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <GraduationCap className="h-4 w-4 text-indigo-500" /> Training Queue
                </CardTitle>
                <Badge variant="purple">{pendingTraining} pending</Badge>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="flex justify-between rounded-lg bg-muted/40 px-3 py-2">
                  <span>Running golden-task evals</span>
                  <span className="font-bold">{runningTraining}</span>
                </div>
                <div className="flex justify-between rounded-lg bg-muted/40 px-3 py-2">
                  <span>Ready for owner approval</span>
                  <span className="font-bold">{pendingTraining}</span>
                </div>
                <p className="text-[11px] text-muted-foreground">Before/after scores verified with instant version rollback.</p>
              </CardContent>
            </Card>
          </Link>

          {/* Card 8: Alerts */}
          <Link href="/app/alerts" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-500" /> Active Alerts
                </CardTitle>
                <Badge variant={activeAlerts.length > 0 ? "red" : "green"}>{activeAlerts.length} open</Badge>
              </CardHeader>
              <CardContent className="space-y-2">
                {activeAlerts.length === 0 && emptyLine("No open alerts.")}
                {activeAlerts.slice(0, 3).map((al) => (
                  <div key={al.id} className="flex items-start gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
                    <span
                      className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                        al.severity === "critical" ? "bg-rose-500" : al.severity === "warning" ? "bg-amber-500" : "bg-blue-500"
                      }`}
                    />
                    <span className="line-clamp-1 font-medium">{al.title}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </Link>

          {/* Card 9: Connectors */}
          <Link href="/app/connectors" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <Plug className="h-4 w-4 text-cyan-500" /> Connectors
                </CardTitle>
                <Badge variant="secondary">
                  {connectors.filter((c) => c.connected).length}/{connectors.length} live
                </Badge>
              </CardHeader>
              <CardContent className="space-y-2">
                {connectors.length === 0 && emptyLine("No connectors configured yet.")}
                {connectors.slice(0, 4).map((c) => (
                  <div key={c.id} className="flex items-center justify-between text-xs">
                    <span className="font-medium">{c.name}</span>
                    <Badge variant={c.connected ? (c.checklistApproved ? "green" : "yellow") : "grey"}>
                      {c.connected ? (c.checklistApproved ? "Connected" : "Needs scope check") : "Offline"}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </Link>

          {/* Card 10: Sandbox Status */}
          <Link href="/app/projects" className="group">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-teal-500" /> Sandbox Status
                </CardTitle>
                <Badge variant={company.activeSandboxes > 0 ? "green" : "secondary"}>{company.activeSandboxes}/{company.maxSandboxes} running</Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">Isolated storage used</span>
                  <span className="font-semibold">
                    {company.storageUsedGb} GB / {company.storageQuotaGb} GB
                  </span>
                </div>
                <Progress value={pct(company.storageUsedGb, company.storageQuotaGb)} />
                {sandboxRuns[0] ? (
                  <div className="flex items-center justify-between rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px]">
                    <span className="truncate font-mono">{sandboxRuns[0].branchName || sandboxRuns[0].taskId}</span>
                    <Badge variant={sandboxRuns[0].status === "failed" ? "red" : sandboxRuns[0].status === "completed" ? "green" : "blue"}>
                      {sandboxRuns[0].status} · {sandboxRuns[0].mode === "docker" ? "docker" : "local"}
                    </Badge>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">No sandbox runs yet.</p>
                )}
              </CardContent>
            </Card>
          </Link>

          {/* Card 11: Activity Feed (spans 2 cols on xl) */}
          <Link href="/app/alerts" className="group md:col-span-2">
            <Card className="h-full transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" /> Live Activity Feed
                </CardTitle>
                <span className="text-xs font-medium text-primary group-hover:underline">View full timeline →</span>
              </CardHeader>
              <CardContent className="space-y-2">
                {activity.length === 0 && emptyLine("No activity recorded yet.")}
                {activity.slice(0, 5).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2 text-xs">
                    <p className="truncate">
                      <span className="font-semibold">{item.actor}</span>{" "}
                      <span className="text-muted-foreground">{item.message}</span>
                    </p>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {formatRelativeTime(item.timestamp)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </Link>
        </div>
      )}
    </div>
  );
}
