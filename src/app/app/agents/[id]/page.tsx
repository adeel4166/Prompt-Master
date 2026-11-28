"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Play,
  Pause,
  Square,
  GraduationCap,
  Shield,
  History,
  Brain,
  Cpu,
  Sliders,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Sparkles,
  Terminal,
  KeyRound,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Progress,
  Select,
} from "@/components/ui/primitives";
import { AgentAvatar, StatusBadge } from "@/components/ui/status-ui";
import { Dialog } from "@/components/ui/dialog";
import { ModelPicker } from "@/components/ui/model-picker";
import { formatMetric, formatRelativeTime, formatTokens, pct } from "@/lib/utils";
import type { ModelId, CredentialSource } from "@/lib/types";

export default function AgentProfilePage() {
  const params = useParams<{ id: string }>();
  const agent = useWorkspaceStore((s) => s.agents.find((a) => a.id === params.id));
  const dept = useWorkspaceStore((s) => s.departments.find((d) => d.id === agent?.departmentId));
  const aiConnections = useWorkspaceStore((s) => s.aiConnections);
  const skills = useWorkspaceStore((s) => s.skills);
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const setAgentStatus = useWorkspaceStore((s) => s.setAgentStatus);
  const updateAgentModel = useWorkspaceStore((s) => s.updateAgentModel);
  const updateAgentCredentialSource = useWorkspaceStore((s) => s.updateAgentCredentialSource);
  const updateAgentTokenLimit = useWorkspaceStore((s) => s.updateAgentTokenLimit);
  const rollbackAgentVersion = useWorkspaceStore((s) => s.rollbackAgentVersion);
  const triggerAgentTraining = useWorkspaceStore((s) => s.triggerAgentTraining);

  const [tab, setTab] = useState<"brief" | "skills" | "connectors" | "memory" | "replay" | "versions" | "firewall">("brief");
  const [agentConnectors, setAgentConnectors] = useState<
    {
      id: string;
      slug: string;
      name: string;
      category: string;
      status: string;
      maskedPreview: string | null;
      scopeMatrix: Record<string, "allow" | "hold" | "deny">;
      discoveredTools: { name: string; description: string; riskLevel: string }[];
      enabled: boolean;
      allowedScopes: string[];
    }[]
  >([]);
  const [savingConnectorId, setSavingConnectorId] = useState<string | null>(null);

  useEffect(() => {
    if (!params.id) return;
    void fetch(`/api/agents/${params.id}/connectors`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.connectors) setAgentConnectors(d.connectors);
      })
      .catch(() => {});
  }, [params.id]);

  const updateAgentConnectorPerm = async (
    connectorId: string,
    enabled: boolean,
    allowedScopes: string[]
  ) => {
    if (!agent) return;
    setSavingConnectorId(connectorId);
    try {
      const res = await fetch(`/api/agents/${agent.id}/connectors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectorId, enabled, allowedScopes }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        pushToast({ title: "Connector permissions not saved", description: data.error, variant: "destructive" });
      } else {
        setAgentConnectors((prev) =>
          prev.map((c) => (c.id === connectorId ? { ...c, enabled, allowedScopes } : c))
        );
        pushToast({
          title: "Connector permissions updated",
          description: "Zero-secret sandbox manifest synced for next run.",
          variant: "success",
        });
      }
    } finally {
      setSavingConnectorId(null);
    }
  };
  const [inspectSkillId, setInspectSkillId] = useState<string | null>(null);
  const [modelModal, setModelModal] = useState(false);
  const [limitModal, setLimitModal] = useState(false);
  const [selectedModel, setSelectedModel] = useState<ModelId>(agent?.model ?? "claude-sonnet-4-6");
  const [savingModel, setSavingModel] = useState(false);
  const [selectedCredentialSource, setSelectedCredentialSource] = useState<CredentialSource>(
    agent?.credentialSource ?? "auto"
  );
  const [limitDraft, setLimitDraft] = useState(String(agent?.tokenLimit ?? ""));

  if (!agent) {
    return (
      <div className="space-y-4">
        <Link href="/app/agents" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Agents
        </Link>
        <Card className="p-8 text-center text-sm text-muted-foreground">Agent not found.</Card>
      </div>
    );
  }

  const tokenPct = pct(agent.tokensUsed, agent.tokenLimit);
  const fw = agent.firewall;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          <Link href="/app/agents" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary">
            <ArrowLeft className="h-3.5 w-3.5" /> Agents Roster
          </Link>
          <div className="flex items-center gap-4">
            <AgentAvatar initials={agent.avatarInitials} color={agent.avatarColor} status={agent.status} size="lg" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight">{agent.name}</h1>
                <StatusBadge status={agent.status} />
                <Badge variant="purple">{agent.level}</Badge>
                {agent.needsTraining && <Badge variant="yellow">Needs Training</Badge>}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {agent.role} ·{" "}
                {dept ? (
                  <Link href={`/app/departments/${dept.id}`} className="text-primary hover:underline">
                    {dept.name}
                  </Link>
                ) : (
                  "Unassigned"
                )}{" "}
                · <span className="font-mono">{agent.model}</span>
                <span className="mx-1.5 text-muted-foreground">·</span>
                <Badge
                  variant={
                    agent.credentialSource === "cli_session"
                      ? "blue"
                      : agent.credentialSource === "api_key"
                      ? "purple"
                      : "outline"
                  }
                  className="text-[10px]"
                >
                  {agent.credentialSource === "cli_session"
                    ? "CLI Subscription Session"
                    : agent.credentialSource === "api_key"
                    ? "BYOK API Key"
                    : "Auto / Workspace Default"}
                </Badge>
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {agent.status !== "working" && (
            <Button size="sm" variant="success" onClick={() => setAgentStatus(agent.id, "working")}>
              <Play className="h-3.5 w-3.5" /> Resume
            </Button>
          )}
          {agent.status === "working" && (
            <Button size="sm" variant="outline" onClick={() => setAgentStatus(agent.id, "idle")}>
              <Pause className="h-3.5 w-3.5" /> Pause
            </Button>
          )}
          {agent.status !== "stopped" && (
            <Button size="sm" variant="destructive" onClick={() => setAgentStatus(agent.id, "stopped")}>
              <Square className="h-3.5 w-3.5" /> Stop
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => void triggerAgentTraining(agent.id)}>
            <GraduationCap className="h-3.5 w-3.5" /> Train
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSelectedModel(agent.model);
              setSelectedCredentialSource(agent.credentialSource ?? "auto");
              setModelModal(true);
            }}
          >
            <Cpu className="h-3.5 w-3.5" /> Change Model & Credential
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setLimitDraft(String(agent.tokenLimit));
              setLimitModal(true);
            }}
          >
            <Sliders className="h-3.5 w-3.5" /> Set Token Limit
          </Button>
        </div>
      </div>

      {/* Top KPI Summary Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-[11px] text-muted-foreground">Brief Alignment Score</p>
          <p className="mt-1 text-2xl font-bold">{agent.score === null ? "Not evaluated" : `${agent.score}/100`}</p>
          <Progress value={agent.score ?? 0} barClassName={(agent.score ?? 0) >= 85 ? "bg-emerald-500" : "bg-amber-500"} className="mt-2 h-1.5" />
        </Card>
        <Card className="p-4">
          <p className="text-[11px] text-muted-foreground">Daily Token Budget</p>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="text-xl font-bold">{formatTokens(agent.tokensUsed)}</span>
            <span className="text-xs text-muted-foreground">/ {formatTokens(agent.tokenLimit)}</span>
          </div>
          <Progress value={tokenPct} className="mt-2 h-1.5" />
        </Card>
        <Card className="p-4">
          <p className="text-[11px] text-muted-foreground">Tasks Completed (project board)</p>
          <p className="mt-1 text-2xl font-bold">{formatMetric(agent.tasksCompleted)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Cache hit rate today: {formatMetric(agent.cacheHitRate, "%")}</p>
        </Card>
        <Card className="p-4">
          <p className="text-[11px] text-muted-foreground">Current Assignment</p>
          <p className="mt-1 line-clamp-2 text-xs font-medium leading-snug">
            {agent.currentTask || <span className="text-muted-foreground">No active task</span>}
          </p>
        </Card>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2" role="tablist">
        {(
          [
            { id: "brief", label: "Brief & History" },
            { id: "skills", label: `Skills (${skills.filter((sk) => sk.assignedAgentIds.includes(agent.id)).length})` },
            { id: "connectors", label: `Connectors & Scopes (${agentConnectors.filter((c) => c.enabled).length})` },
            { id: "memory", label: `Memory (${agent.memory.length})` },
            { id: "replay", label: "Task Replay Timeline" },
            { id: "versions", label: `Version History (${agent.versions.length})` },
            { id: "firewall", label: "Firewall Policy" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
              tab === t.id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === "connectors" && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Connectors & Granular Scopes</CardTitle>
              <p className="text-xs text-muted-foreground">
                Control which workspace connectors and MCP tools {agent.name} can invoke via the zero-secret sandbox bridge.
              </p>
            </div>
            <Link href="/app/connectors">
              <Button size="sm" variant="outline">Manage Workspace Connectors →</Button>
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {agentConnectors.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No workspace connectors configured yet. Connect GitHub, Linear, Figma, or Custom MCP servers in /app/connectors.
              </p>
            ) : (
              agentConnectors.map((conn) => (
                <div key={conn.id} className="rounded-xl border border-border p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            conn.status === "connected" ? "bg-emerald-500" : "bg-slate-400"
                          }`}
                        />
                        <span className="text-sm font-bold">{conn.name}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {conn.slug}
                        </Badge>
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                        {conn.maskedPreview || "Encrypted in vault"}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={conn.enabled ? "success" : "outline"}
                      disabled={savingConnectorId === conn.id || conn.status !== "connected"}
                      onClick={() =>
                        void updateAgentConnectorPerm(
                          conn.id,
                          !conn.enabled,
                          conn.allowedScopes.length > 0
                            ? conn.allowedScopes
                            : conn.discoveredTools.map((t) => t.name)
                        )
                      }
                    >
                      {conn.enabled ? "Enabled for Agent" : "Enable Connector"}
                    </Button>
                  </div>

                  {conn.enabled && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
                      {conn.discoveredTools.map((tool) => {
                        const checked = conn.allowedScopes.includes(tool.name);
                        const policy = conn.scopeMatrix[tool.name] ?? "hold";
                        return (
                          <button
                            key={tool.name}
                            type="button"
                            disabled={savingConnectorId === conn.id || policy === "deny"}
                            onClick={() => {
                              const nextScopes = checked
                                ? conn.allowedScopes.filter((s) => s !== tool.name)
                                : [...conn.allowedScopes, tool.name];
                              void updateAgentConnectorPerm(conn.id, true, nextScopes);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors ${
                              policy === "deny"
                                ? "border-rose-500/30 bg-rose-500/10 text-rose-500 opacity-60 cursor-not-allowed"
                                : checked
                                ? "border-primary bg-primary/10 text-primary font-semibold"
                                : "border-border text-muted-foreground hover:border-primary/40"
                            }`}
                          >
                            <span>{policy === "deny" ? "✕" : checked ? "✓" : "+"}</span>
                            <span>{tool.name}</span>
                            <Badge
                              variant={policy === "allow" ? "green" : policy === "hold" ? "yellow" : "red"}
                              className="text-[9px] px-1 py-0"
                            >
                              {policy}
                            </Badge>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {tab === "skills" && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base">Assigned Agent Skills (`SKILL.md`)</CardTitle>
              <p className="text-xs text-muted-foreground">
                Toggle skills on/off for {agent.name}. Enabled skills are materialized to `.agents/skills/&lt;slug&gt;/SKILL.md` in sandboxes.
              </p>
            </div>
            <Link href="/app/skills">
              <Button size="sm" variant="outline">Manage Skills Library</Button>
            </Link>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {skills.length === 0 ? (
              <p className="text-muted-foreground">No workspace skills installed yet. Visit Skills Library to install or import.</p>
            ) : (
              skills.map((sk) => {
                const assigned = sk.assignedAgentIds.includes(agent.id);
                const expanded = inspectSkillId === sk.id;
                return (
                  <div key={sk.id} className="rounded-xl border border-border p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold">{sk.name}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">{sk.slug}</Badge>
                          <Badge variant={sk.securityStatus === "verified" ? "green" : "yellow"} className="text-[10px]">
                            {sk.securityStatus}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-muted-foreground">{sk.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px]"
                          onClick={() => setInspectSkillId(expanded ? null : sk.id)}
                        >
                          {expanded ? "Hide SKILL.md" : "Inspect SKILL.md"}
                        </Button>
                        <Button
                          size="sm"
                          variant={assigned ? "success" : "outline"}
                          className="h-7 text-[11px]"
                          onClick={async () => {
                            const res = await fetch(`/api/agents/${agent.id}/skills`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ skillId: sk.id, enabled: !assigned, remove: assigned }),
                            });
                            const data = (await res.json().catch(() => ({}))) as { error?: string };
                            if (!res.ok) {
                              pushToast({ title: "Blocked", description: data.error, variant: "destructive" });
                              return;
                            }
                            pushToast({
                              title: assigned ? "Skill Unassigned" : "Skill Enabled",
                              description: `${sk.name} ${assigned ? "removed from" : "assigned to"} ${agent.name}.`,
                              variant: "success",
                            });
                            void refreshWorkspaceLive();
                          }}
                        >
                          {assigned ? "Enabled ✓" : "Enable Skill"}
                        </Button>
                      </div>
                    </div>
                    {expanded && (
                      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-3 font-mono text-[11px]">
                        {sk.skillMarkdown}
                      </pre>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {tab === "brief" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Agent Brief</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <p className="font-semibold text-muted-foreground uppercase text-[10px]">Purpose (Why this agent exists)</p>
                <p className="mt-1 text-sm">{agent.brief.purpose || <span className="text-muted-foreground">Not set</span>}</p>
              </div>
              <div>
                <p className="font-semibold text-muted-foreground uppercase text-[10px]">Job Description</p>
                <p className="mt-1 text-sm">{agent.brief.job || <span className="text-muted-foreground">Not set</span>}</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-3.5">
                  <p className="font-semibold text-emerald-700 dark:text-emerald-300">Success Criteria (KPIs)</p>
                  {agent.brief.kpis.length === 0 && <p className="mt-2 text-muted-foreground">No KPIs defined.</p>}
                  <ul className="mt-2 list-disc pl-4 space-y-1">
                    {agent.brief.kpis.map((k, i) => (
                      <li key={i}>{k}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.04] p-3.5">
                  <p className="font-semibold text-rose-700 dark:text-rose-300">Boundaries (What NOT to do)</p>
                  {agent.brief.boundaries.length === 0 && <p className="mt-2 text-muted-foreground">No boundaries defined.</p>}
                  <ul className="mt-2 list-disc pl-4 space-y-1">
                    {agent.brief.boundaries.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>
              </div>
              <div>
                <p className="font-semibold text-muted-foreground uppercase text-[10px] mb-1.5">Granted Tools</p>
                <div className="flex flex-wrap gap-1.5">
                  {agent.tools.length === 0 && <span className="text-muted-foreground">No tools granted in the brief.</span>}
                  {agent.tools.map((tool) => (
                    <Badge key={tool} variant="secondary">
                      {tool}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent Task History</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {agent.history.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No per-agent task history is available from the server yet. See Projects for assigned tasks.
                </p>
              ) : (
                agent.history.map((h) => (
                  <div key={h.id} className="rounded-lg border border-border p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{h.title}</span>
                      <Badge variant={h.outcome === "passed" ? "green" : h.outcome === "failed" ? "red" : "yellow"}>
                        {h.outcome}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {h.date} · {formatTokens(h.tokens)} tokens
                    </p>
                  </div>
                ))
              )}

              <div className="mt-4 rounded-xl bg-muted/50 p-3 text-xs space-y-1.5">
                <p className="font-semibold">HR Evaluator Notes</p>
                <p className="text-muted-foreground">{agent.hrSummary || "Not evaluated yet. Run an HR evaluation from Agent Health."}</p>
                {agent.hrRecommendations.length > 0 && (
                  <ul className="list-disc pl-4 text-muted-foreground">
                    {agent.hrRecommendations.map((rec, i) => (
                      <li key={i}>{rec}</li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "memory" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Brain className="h-4 w-4 text-primary" /> Agent Memory
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Read-only: memory is written by the agent runtime. Editing memory from the dashboard is not supported by the server yet.
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            {agent.memory.length === 0 ? (
              <p className="text-xs text-muted-foreground">No persistent memory items saved for this agent yet.</p>
            ) : (
              agent.memory.map((m) => (
                <div key={m.id} className="rounded-xl border border-border p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{m.key}</span>
                    <span className="text-[11px] text-muted-foreground">{formatRelativeTime(m.updatedAt)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground whitespace-pre-wrap">{m.value}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {tab === "replay" && (
        <Card>
          <CardHeader>
            <CardTitle>Task Replay Timeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {agent.replayTimeline.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No replay steps recorded for this agent yet. Sandbox run summaries are listed on the Office page.
              </p>
            )}
            {agent.replayTimeline.map((step, i) => {
              const Icon = step.status === "ok" ? CheckCircle2 : step.status === "warn" ? AlertTriangle : XCircle;
              const color =
                step.status === "ok" ? "text-emerald-500" : step.status === "warn" ? "text-amber-500" : "text-rose-500";
              return (
                <div key={step.id} className="flex items-start gap-3 rounded-xl border border-border p-3.5">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold">
                        Step {i + 1}: {step.action}
                      </p>
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Badge variant="outline">{step.tool}</Badge>
                        <span>{formatTokens(step.tokens)} tok</span>
                        <span>{formatRelativeTime(step.timestamp)}</span>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{step.detail}</p>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {tab === "versions" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-primary" /> Prompt & Brief Version History
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {agent.versions.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Version history is not exposed by the server yet. Approved training proposals are listed in the Training tab.
              </p>
            )}
            {agent.versions.map((v) => (
              <div key={v.version} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold">{v.version}</span>
                    {v.active && <Badge variant="green">Active</Badge>}
                    <Badge variant="outline">Score {v.score}/100</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {v.summary} · Released {v.date}
                  </p>
                </div>
                {!v.active && (
                  <Button size="sm" variant="outline" onClick={() => void rollbackAgentVersion(agent.id, v.version)}>
                    <RotateCcw className="h-3.5 w-3.5" /> Rollback to {v.version}
                  </Button>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {tab === "firewall" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-500" /> Sandbox Firewall & Guardrail Policy
            </CardTitle>
          </CardHeader>
          {!fw ? (
            <CardContent className="text-xs text-muted-foreground">
              Firewall policy is not available from the server yet. Policies are still enforced server-side on every sandbox run.
            </CardContent>
          ) : (
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
            <div className="rounded-xl border border-border p-4 space-y-2">
              <p className="font-semibold">Allowed Repositories</p>
              <div className="flex flex-wrap gap-1.5">
                {fw.allowedRepos.map((repo) => (
                  <Badge key={repo} variant="secondary" className="font-mono">
                    {repo}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="rounded-xl border border-border p-4 space-y-1.5">
              <p className="font-semibold">Network & Sandbox Isolation</p>
              <p className="text-muted-foreground">Mode: {fw.networkAccess}</p>
              <p className="text-muted-foreground">PII Redaction: {fw.piiRedaction ? "Enforced" : "Off"}</p>
            </div>
            <div className="rounded-xl border border-border p-4 space-y-1.5">
              <p className="font-semibold">Git & Release Restrictions</p>
              <p className="text-muted-foreground">Direct merge to main: {fw.canMergeMain ? "Allowed" : "Blocked (Approval required)"}</p>
              <p className="text-muted-foreground">Production deploy: {fw.canDeployProd ? "Allowed" : "Blocked (Red 2FA required)"}</p>
            </div>
            <div className="rounded-xl border border-border p-4 space-y-1.5">
              <p className="font-semibold">Diff Blast Radius</p>
              <p className="text-muted-foreground">Max files modified per PR: {fw.maxFilesPerPr}</p>
            </div>
          </CardContent>
          )}
        </Card>
      )}

      {/* Change Model Modal */}
      <Dialog
        open={modelModal}
        onClose={() => setModelModal(false)}
        title={`Configure Model & Credentials for ${agent.name}`}
        description="Pick from the models your connected providers expose right now, then choose how this agent is billed."
        className="max-w-xl"
      >
        <div className="space-y-5 text-sm">
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="agent-model-picker" className="text-[13px] font-semibold">Primary LLM Model</label>
              <span className="text-[11px] text-muted-foreground">Live from connected providers</span>
            </div>
            <ModelPicker
              id="agent-model-picker"
              value={selectedModel}
              onChange={(id, m) => {
                if (!id) return;
                setSelectedModel(id);
                if (m && selectedCredentialSource !== "auto") {
                  setSelectedCredentialSource(m.authMode === "cli_oauth" ? "cli_session" : "api_key");
                }
              }}
            />
          </section>

          <section className="space-y-2">
            <p className="text-[13px] font-semibold">Credential Source</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Credential source">
              {([
                { id: "auto", title: "Auto-Routed", hint: "Workspace default", Icon: Sparkles },
                { id: "cli_session", title: "CLI Subscription", hint: "Flat plan · $0 tokens", Icon: Terminal },
                { id: "api_key", title: "Workspace API Key", hint: "Metered BYOK", Icon: KeyRound },
              ] as const).map(({ id, title, hint, Icon }) => {
                const active = selectedCredentialSource === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setSelectedCredentialSource(id)}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                      active ? "border-primary bg-primary/[0.06] ring-1 ring-primary/30" : "border-border hover:border-primary/40 hover:bg-accent/50"
                    }`}
                  >
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${active ? "text-primary" : "text-muted-foreground"}`} />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium leading-tight">{title}</span>
                      <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">{hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="rounded-xl border border-border bg-muted/40 p-3.5">
            <p className="text-[12px] font-semibold">Quota &amp; billing impact</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              {selectedCredentialSource === "cli_session" &&
                "Runs the official CLI with your workspace's own subscription login. Uses your plan's 5-hour and weekly allowance; no per-token charge."}
              {selectedCredentialSource === "api_key" &&
                "Calls the provider API with your encrypted workspace key. Every token is billed to your provider account and counts toward the monthly spend cap."}
              {selectedCredentialSource === "auto" &&
                "Uses whatever this provider is connected with: the CLI subscription when that is linked, otherwise the workspace API key. Smart routing rules in Usage & Costs still apply."}
            </p>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setModelModal(false)}>
              Cancel
            </Button>
            <Button
              disabled={savingModel || !selectedModel}
              onClick={async () => {
                setSavingModel(true);
                if (selectedModel !== agent.model) await updateAgentModel(agent.id, selectedModel);
                if (selectedCredentialSource !== agent.credentialSource)
                  await updateAgentCredentialSource(agent.id, selectedCredentialSource);
                setSavingModel(false);
                setModelModal(false);
              }}
            >
              {savingModel ? "Saving..." : "Apply Model & Credential"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Token Limit Modal */}
      <Dialog open={limitModal} onClose={() => setLimitModal(false)} title={`Set Daily Token Limit for ${agent.name}`}>
        <div className="space-y-4">
          <Input
            type="number"
            min={50000}
            step={25000}
            value={limitDraft}
            onChange={(e) => setLimitDraft(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            80% warning alert and 100% auto-pause will recalculate immediately.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setLimitModal(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const n = Number(limitDraft);
                if (n >= 50000) void updateAgentTokenLimit(agent.id, n);
                setLimitModal(false);
              }}
            >
              Save Token Limit
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
