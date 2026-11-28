"use client";

import React, { useState } from "react";
import Link from "next/link";
import { GraduationCap, CheckCircle2, XCircle, RotateCcw, ArrowRight, Sparkles } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, EmptyState } from "@/components/ui/primitives";
import { AgentAvatar } from "@/components/ui/status-ui";
import { formatRelativeTime } from "@/lib/utils";

export default function TrainingPage() {
  const requests = useWorkspaceStore((s) => s.trainingRequests);
  const agents = useWorkspaceStore((s) => s.agents);
  const approveTraining = useWorkspaceStore((s) => s.approveTraining);
  const rollbackTraining = useWorkspaceStore((s) => s.rollbackTraining);
  const [busyId, setBusyId] = useState<string | null>(null);
  const run = async (id: string, fn: (id: string) => Promise<void>) => {
    setBusyId(id);
    try {
      await fn(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Agent Training & Golden-Task Evals</h1>
          <p className="text-xs text-muted-foreground">
            Prompt, example, and guardrail updates proposed by CEO Jarvis and HR — verified on golden tasks before rollout.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="purple">{requests.filter((r) => r.status === "pending").length} pending approval</Badge>
          <Badge variant="yellow">{requests.filter((r) => r.status === "running").length} running evals</Badge>
        </div>
      </div>

      <div className="space-y-4">
        {requests.length === 0 && (
          <EmptyState
            icon={<GraduationCap className="h-5 w-5" />}
            title="No training proposals"
            description="Proposals appear here after an HR evaluation flags an agent. Run one from Agent Health."
            action={
              <Link href="/app/hr">
                <Button size="sm" variant="outline">Open Agent Health</Button>
              </Link>
            }
          />
        )}
        {requests.map((req) => {
          const agent = agents.find((a) => a.id === req.agentId);
          const gain = req.afterScore - req.beforeScore;

          return (
            <Card key={req.id} className="overflow-hidden">
              <CardContent className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {agent && (
                      <Link href={`/app/agents/${agent.id}`}>
                        <AgentAvatar initials={agent.avatarInitials} color={agent.avatarColor} status={agent.status} />
                      </Link>
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">{req.id}</span>
                        <Badge
                          variant={
                            req.status === "approved"
                              ? "green"
                              : req.status === "running"
                              ? "yellow"
                              : req.status === "rolled_back"
                              ? "grey"
                              : "purple"
                          }
                        >
                          {req.status.replace("_", " ").toUpperCase()}
                        </Badge>
                        <Badge variant="outline">Proposed by {req.proposedBy}</Badge>
                        <Badge variant="outline" className="font-mono">
                          {req.versionFrom} → {req.versionTo}
                        </Badge>
                      </div>
                      <h3 className="mt-1 text-base font-bold">{req.title}</h3>
                      <p className="text-xs text-muted-foreground">
                        Target: <span className="font-medium text-foreground">{agent?.name ?? req.agentId}</span> ·{" "}
                        {formatRelativeTime(req.createdAt)}
                      </p>
                    </div>
                  </div>

                  {/* Before / After Score Box */}
                  <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-center">
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">Before</p>
                      <p className="text-lg font-bold text-amber-600 dark:text-amber-400">{req.beforeScore}</p>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">After</p>
                      <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400">{req.afterScore}</p>
                    </div>
                    <Badge variant={gain >= 0 ? "green" : "red"}>{gain >= 0 ? `+${gain}` : gain} pts</Badge>
                  </div>
                </div>

                <p className="text-xs text-muted-foreground leading-relaxed">{req.reason}</p>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {/* Proposed Prompt Changes */}
                  <div className="rounded-xl border border-border bg-muted/30 p-3.5 text-xs space-y-2">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <Sparkles className="h-3.5 w-3.5 text-primary" /> Proposed Prompt & Rule Diff
                    </p>
                    {req.proposedChanges.length === 0 && <p className="text-muted-foreground">No changes listed.</p>}
                    <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                      {req.proposedChanges.map((ch, idx) => (
                        <li key={idx}>{ch}</li>
                      ))}
                    </ul>
                  </div>

                  {/* Golden Task Results */}
                  <div className="rounded-xl border border-border p-3.5 text-xs space-y-2">
                    <p className="font-semibold">Golden-Task Benchmark Results</p>
                    <div className="space-y-1.5">
                      {req.goldenTasks.length === 0 && (
                        <p className="text-muted-foreground">Golden tasks run when the proposal is approved.</p>
                      )}
                      {req.goldenTasks.map((gt, idx) => (
                        <div key={idx} className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5">
                          <span className="truncate">{gt.name}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="inline-flex items-center gap-1 text-[11px]">
                              {gt.before === "pass" ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 text-rose-500" />
                              )}
                              {gt.before}
                            </span>
                            <ArrowRight className="h-3 w-3 text-muted-foreground" />
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                                gt.after === "pass" ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {gt.after === "pass" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                              {gt.after}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <Link href={`/app/agents/${req.agentId}`} className="text-xs font-medium text-primary hover:underline">
                    Open {agent?.name ?? "agent"} profile →
                  </Link>
                  <div className="flex items-center gap-2">
                    {req.status === "approved" && (
                      <Button size="sm" variant="outline" disabled={busyId === req.id} onClick={() => void run(req.id, rollbackTraining)}>
                        <RotateCcw className="h-3.5 w-3.5" /> {busyId === req.id ? "Rolling back..." : `Rollback to ${req.versionFrom}`}
                      </Button>
                    )}
                    {req.status === "pending" && (
                      <Button size="sm" variant="success" disabled={busyId === req.id} onClick={() => void run(req.id, approveTraining)}>
                        <GraduationCap className="h-4 w-4" /> {busyId === req.id ? "Running golden tasks..." : `Approve Training (${req.versionTo})`}
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
