"use client";

import React, { useState } from "react";
import Link from "next/link";
import { HelpCircle, Send, CheckCircle2 } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, EmptyState, Textarea } from "@/components/ui/primitives";
import { AgentAvatar } from "@/components/ui/status-ui";
import { formatRelativeTime } from "@/lib/utils";

export default function HumanQuestionsPage() {
  const questions = useWorkspaceStore((s) => s.questions);
  const agents = useWorkspaceStore((s) => s.agents);
  const projects = useWorkspaceStore((s) => s.projects);
  const answerQuestion = useWorkspaceStore((s) => s.answerQuestion);

  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const openQuestions = questions.filter((q) => q.status === "open");
  const answeredQuestions = questions.filter((q) => q.status === "answered");

  const submitAnswer = (id: string, value?: string) => {
    const text = (value ?? drafts[id] ?? "").trim();
    if (!text) return;
    void answerQuestion(id, text);
    setDrafts((prev) => ({ ...prev, [id]: "" }));
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">Human Questions Inbox</h1>
            <Badge variant={openQuestions.length > 0 ? "yellow" : "green"}>{openQuestions.length} waiting</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            When agents encounter product ambiguity or policy decisions, they pause and ask you here instead of guessing.
          </p>
        </div>
      </div>

      {openQuestions.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-5 w-5 text-emerald-500" />}
          title="All agent questions answered"
          description="No agents are blocked waiting on product or policy input right now."
        />
      ) : (
        <div className="space-y-4">
          {openQuestions.map((q) => {
            const agent = agents.find((a) => a.id === q.agentId);
            const project = projects.find((p) => p.id === q.projectId);
            return (
              <Card key={q.id} className="border-amber-500/30">
                <CardContent className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {agent && (
                        <Link href={`/app/agents/${agent.id}`}>
                          <AgentAvatar initials={agent.avatarInitials} color={agent.avatarColor} status={agent.status} />
                        </Link>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{q.id}</span>
                          <Badge variant="yellow">
                            <HelpCircle className="h-3 w-3" /> Awaiting Owner
                          </Badge>
                          {project && <Badge variant="outline">{project.name}</Badge>}
                        </div>
                        <h3 className="mt-1 text-base font-bold">{q.question}</h3>
                        <p className="text-xs text-muted-foreground">
                          Asked by <span className="font-medium text-foreground">{agent?.name ?? q.agentId}</span> ·{" "}
                          {formatRelativeTime(q.askedAt)}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-muted/40 p-3.5 text-xs leading-relaxed text-foreground/90">
                    <span className="font-semibold">Context from agent: </span>
                    {q.context}
                  </div>

                  {q.options && q.options.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-muted-foreground">Quick-pick recommended decision:</p>
                      <div className="flex flex-wrap gap-2">
                        {q.options.map((opt) => (
                          <Button key={opt} size="sm" variant="outline" onClick={() => submitAnswer(q.id, opt)}>
                            {opt}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitAnswer(q.id);
                    }}
                    className="space-y-2 border-t border-border pt-3"
                  >
                    <Textarea
                      placeholder="Or type a custom decision / instruction for this agent..."
                      value={drafts[q.id] ?? ""}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    />
                    <div className="flex justify-end">
                      <Button type="submit" size="sm">
                        <Send className="h-3.5 w-3.5" /> Send Answer & Unblock Agent
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {answeredQuestions.length > 0 && (
        <div className="space-y-3 pt-2">
          <h2 className="text-sm font-semibold text-muted-foreground">Recently Answered ({answeredQuestions.length})</h2>
          {answeredQuestions.map((q) => {
            const agent = agents.find((a) => a.id === q.agentId);
            return (
              <Card key={q.id} className="p-4 opacity-85">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold">
                    {q.id} · {agent?.name}: {q.question}
                  </span>
                  <Badge variant="green">Answered</Badge>
                </div>
                <p className="mt-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                  <span className="font-semibold">{q.answeredBy ? `Answer by ${q.answeredBy}:` : "Answer:"}</span> {q.answer}
                </p>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
