"use client";

import React, { useState } from "react";
import Link from "next/link";
import { HeartPulse, GraduationCap, CheckCircle2, AlertTriangle, Sparkles } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, EmptyState, Progress } from "@/components/ui/primitives";
import { AgentAvatar, StatusBadge } from "@/components/ui/status-ui";

export default function AgentHealthHrPage() {
  const agents = useWorkspaceStore((s) => s.agents);
  const departments = useWorkspaceStore((s) => s.departments);
  const triggerAgentTraining = useWorkspaceStore((s) => s.triggerAgentTraining);
  const runHrEvaluation = useWorkspaceStore((s) => s.runHrEvaluation);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [queueingId, setQueueingId] = useState<string | null>(null);

  const scoredAgents = agents.filter((a) => a.score !== null);
  const avgScore = scoredAgents.length > 0 ? Math.round(scoredAgents.reduce((s, a) => s + (a.score ?? 0), 0) / scoredAgents.length) : null;
  const flaggedCount = agents.filter((a) => a.needsTraining).length;
  const visible = onlyFlagged ? agents.filter((a) => a.needsTraining) : [...agents].sort((a, b) => (a.score ?? 101) - (b.score ?? 101));

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Agent Health (HR)</h1>
          <p className="text-xs text-muted-foreground">
            Continuous brief-vs-output grading, actionable HR coaching rules, and automated training flags.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="default"
            disabled={evaluating}
            onClick={async () => {
              setEvaluating(true);
              await runHrEvaluation();
              setEvaluating(false);
            }}
          >
            <Sparkles className="h-3.5 w-3.5" /> {evaluating ? "Evaluating..." : "Run HR Evaluation"}
          </Button>
          <Button size="sm" variant={onlyFlagged ? "default" : "outline"} onClick={() => setOnlyFlagged((v) => !v)}>
            {onlyFlagged ? `Showing Needs Training (${flaggedCount})` : `Filter: Needs Training (${flaggedCount})`}
          </Button>
          <Link href="/app/training">
            <Button size="sm" variant="outline">
              <GraduationCap className="h-4 w-4" /> Open Training Queue
            </Button>
          </Link>
        </div>
      </div>

      {/* HR Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Company Avg Brief Score</p>
          <p className="mt-1 text-2xl font-bold">{avgScore === null ? "—" : `${avgScore}/100`}</p>
          <Progress value={avgScore ?? 0} barClassName="bg-emerald-500" className="mt-2 h-1.5" />
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Healthy Agents (Meeting Brief)</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {agents.length - flaggedCount} / {agents.length}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">Not flagged by the latest HR evaluation</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Flagged &ldquo;Needs Training&rdquo;</p>
          <p className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400">{flaggedCount}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Flagged by HR evaluation or with a pending training proposal</p>
        </Card>
      </div>

      {/* Agent HR Scorecards */}
      <div className="space-y-3">
        {visible.length === 0 && (
          <EmptyState
            icon={<HeartPulse className="h-5 w-5" />}
            title={agents.length === 0 ? "No agents yet" : "No agents need training"}
            description={
              agents.length === 0
                ? "Hire an agent to start HR evaluations."
                : "Every agent is on brief according to the latest evaluation."
            }
          />
        )}
        {visible.map((ag) => {
          const dept = departments.find((d) => d.id === ag.departmentId);
          return (
            <Card key={ag.id} className={ag.needsTraining ? "border-amber-500/40" : ""}>
              <CardContent className="p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="flex items-start gap-3.5 max-w-2xl">
                    <Link href={`/app/agents/${ag.id}`}>
                      <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} />
                    </Link>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/app/agents/${ag.id}`} className="text-sm font-bold hover:text-primary">
                          {ag.name}
                        </Link>
                        <StatusBadge status={ag.status} />
                        <Badge variant="outline">{dept?.name ?? "Unassigned"}</Badge>
                        <Badge variant="secondary">{ag.level}</Badge>
                        {ag.needsTraining ? (
                          <Badge variant="yellow">
                            <AlertTriangle className="h-3 w-3" /> Needs Training
                          </Badge>
                        ) : (
                          <Badge variant="green">
                            <CheckCircle2 className="h-3 w-3" /> On Brief
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{ag.hrSummary || "Not evaluated yet — run an HR evaluation."}</p>

                      <div className="rounded-xl bg-muted/40 p-3 text-xs space-y-1">
                        <p className="flex items-center gap-1.5 font-semibold text-foreground">
                          <Sparkles className="h-3.5 w-3.5 text-primary" /> HR Coaching Recommendations
                        </p>
                        {ag.hrRecommendations.length === 0 && (
                          <p className="text-muted-foreground">No recommendations recorded.</p>
                        )}
                        <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                          {ag.hrRecommendations.map((rec, i) => (
                            <li key={i}>{rec}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-row lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0 min-w-[180px]">
                    <div className="text-left lg:text-right w-full">
                      <span className="text-[11px] text-muted-foreground">Score vs Brief</span>
                      <p className="text-2xl font-bold">{ag.score === null ? "—" : `${ag.score}/100`}</p>
                      <Progress
                        value={ag.score ?? 0}
                        barClassName={ag.score === null ? "bg-muted" : ag.score >= 85 ? "bg-emerald-500" : ag.score >= 75 ? "bg-amber-500" : "bg-rose-500"}
                        className="mt-1 h-1.5"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Link href={`/app/agents/${ag.id}`}>
                        <Button size="sm" variant="outline">
                          Inspect Brief
                        </Button>
                      </Link>
                      <Button
                        size="sm"
                        disabled={queueingId === ag.id}
                        onClick={async () => {
                          setQueueingId(ag.id);
                          await triggerAgentTraining(ag.id);
                          setQueueingId(null);
                        }}
                      >
                        <HeartPulse className="h-3.5 w-3.5" /> {queueingId === ag.id ? "Evaluating..." : "Queue Training"}
                      </Button>
                    </div>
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
