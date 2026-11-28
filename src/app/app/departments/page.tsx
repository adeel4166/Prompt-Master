"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Building2, Plus, Pause, Play, ArrowRight, Bot, FolderKanban } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Progress, Textarea } from "@/components/ui/primitives";
import { AgentAvatar, HealthBadge } from "@/components/ui/status-ui";
import { Dialog } from "@/components/ui/dialog";
import { formatCurrency, formatTokens, pct } from "@/lib/utils";

export default function DepartmentsPage() {
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const projects = useWorkspaceStore((s) => s.projects);
  const toggleDepartmentPause = useWorkspaceStore((s) => s.toggleDepartmentPause);
  const createDepartment = useWorkspaceStore((s) => s.createDepartment);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [budget, setBudget] = useState("250");
  const [tokenLimit, setTokenLimit] = useState("800000");
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !purpose.trim() || creating) return;
    setCreating(true);
    const id = await createDepartment({
      name: name.trim(),
      purpose: purpose.trim(),
      monthlyBudgetUsd: Number(budget),
      tokenLimit: Number(tokenLimit),
    });
    setCreating(false);
    if (!id) return; // store already toasted the server error; keep the dialog open
    setName("");
    setPurpose("");
    setCreateOpen(false);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Departments</h1>
          <p className="text-xs text-muted-foreground">
            Each department is a virtual room with its own brief, token ceiling, agents, and health score.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/app/create">
            <Button variant="outline" size="sm">
              <Bot className="h-3.5 w-3.5" /> Hire Agent
            </Button>
          </Link>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> Create Department
          </Button>
        </div>
      </div>

      {departments.length === 0 && (
        <Card className="p-10 text-center">
          <Building2 className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-sm font-semibold">No departments yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Create a department to give your agents a room, budget and token ceiling.</p>
          <Button size="sm" className="mt-4" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> Create Department
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {departments.map((dept) => {
          const deptAgents = agents.filter((a) => a.departmentId === dept.id);
          const deptProjects = projects.filter((p) => p.departmentIds.includes(dept.id));
          const tokenPct = pct(dept.tokensUsed, dept.tokenLimit);
          const working = deptAgents.filter((a) => a.status === "working").length;

          return (
            <Card key={dept.id} className="flex flex-col justify-between transition-all hover:border-primary/40 hover:shadow-md">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Building2 className="h-4 w-4 text-primary" />
                      <Link href={`/app/departments/${dept.id}`} className="text-base font-bold hover:text-primary">
                        {dept.name}
                      </Link>
                      <HealthBadge health={dept.health} />
                      {dept.paused && <Badge variant="grey">Paused</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{dept.purpose}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void toggleDepartmentPause(dept.id)}
                    aria-label={`${dept.paused ? "Resume" : "Pause"} ${dept.name}`}
                  >
                    {dept.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    {dept.paused ? "Resume" : "Pause"}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {/* Token usage bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Daily Token Usage</span>
                    <span className="font-medium">
                      {formatTokens(dept.tokensUsed)} / {formatTokens(dept.tokenLimit)}
                      {dept.tokensUsed !== null ? ` (${tokenPct}%)` : ""}
                    </span>
                  </div>
                  <Progress value={tokenPct} />
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <span className="text-[11px] text-muted-foreground">Agents</span>
                    <p className="mt-0.5 font-bold">
                      {working}/{deptAgents.length} active
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <span className="text-[11px] text-muted-foreground">Monthly Spend</span>
                    <p className="mt-0.5 font-bold">
                      {formatCurrency(dept.spentUsd)} / {formatCurrency(dept.monthlyBudgetUsd)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <span className="text-[11px] text-muted-foreground">Projects</span>
                    <p className="mt-0.5 font-bold flex items-center gap-1">
                      <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" /> {deptProjects.length}
                    </p>
                  </div>
                </div>

                {/* Agent Avatars + View Link */}
                <div className="flex items-center justify-between border-t border-border pt-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {deptAgents.map((ag) => (
                      <Link key={ag.id} href={`/app/agents/${ag.id}`} title={`${ag.name} (${ag.status})`}>
                        <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} size="sm" />
                      </Link>
                    ))}
                    {deptAgents.length === 0 && (
                      <span className="text-[11px] text-muted-foreground">No agents hired yet</span>
                    )}
                  </div>
                  <Link
                    href={`/app/departments/${dept.id}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    Open Room <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Department"
        description="Provision a new virtual office room with its own budget, token ceiling, and brief."
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="dept-name">
              Department Name
            </label>
            <Input
              id="dept-name"
              required
              placeholder="e.g. Growth Engineering, Data Platform, Security"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="dept-purpose">
              Purpose & Mission
            </label>
            <Textarea
              id="dept-purpose"
              required
              placeholder="What outcomes does this department own?"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="dept-budget">
                Monthly Budget (USD)
              </label>
              <Input
                id="dept-budget"
                type="number"
                min={50}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="dept-tokens">
                Daily Token Limit
              </label>
              <Input
                id="dept-tokens"
                type="number"
                min={100000}
                step={50000}
                value={tokenLimit}
                onChange={(e) => setTokenLimit(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Creating..." : "Create Department"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
