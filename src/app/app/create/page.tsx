"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Building2, CheckCircle2, ArrowRight, ArrowLeft } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select, Textarea } from "@/components/ui/primitives";
import type { AgentLevel, ModelId, CredentialSource } from "@/lib/types";

const AVAILABLE_TOOLS = [
  "GitHub",
  "Terminal",
  "Playwright",
  "Postgres Sandbox",
  "Figma",
  "Storybook",
  "Semgrep",
  "Docker Sandbox",
  "Metrics API",
];

export default function CreateWizardPage() {
  const router = useRouter();
  const departments = useWorkspaceStore((s) => s.departments);
  const skills = useWorkspaceStore((s) => s.skills);
  const createAgent = useWorkspaceStore((s) => s.createAgent);
  const createDepartment = useWorkspaceStore((s) => s.createDepartment);

  const [mode, setMode] = useState<"agent" | "department">("agent");
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Agent form state
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [departmentId, setDepartmentId] = useState(departments[0]?.id ?? "dept-eng");
  const [level, setLevel] = useState<AgentLevel>("Senior");
  const [purpose, setPurpose] = useState("");
  const [job, setJob] = useState("");
  const [kpisText, setKpisText] = useState("Zero TypeScript or lint errors\n>= 90% test coverage on touched modules");
  const [boundariesText, setBoundariesText] = useState("Never merge directly to main\nNever deploy to production without Red 2FA approval");
  const [model, setModel] = useState<ModelId>("claude-sonnet-4");
  const [credentialSource, setCredentialSource] = useState<CredentialSource>("auto");
  const [tokenLimit, setTokenLimit] = useState("450000");
  const [tools, setTools] = useState<string[]>(["GitHub", "Terminal"]);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);

  // Department form state
  const [deptName, setDeptName] = useState("");
  const [deptPurpose, setDeptPurpose] = useState("");
  const [deptBudget, setDeptBudget] = useState("300");
  const [deptTokenCap, setDeptTokenCap] = useState("900000");

  const toggleTool = (tool: string) => {
    setTools((prev) => (prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]));
  };

  const handleHireAgent = () => {
    const id = createAgent({
      name: name.trim() || "Nova Agent",
      role: role.trim() || "Software Engineer",
      departmentId,
      model,
      credentialSource,
      level,
      tokenLimit: Number(tokenLimit) || 450_000,
      tools,
      brief: {
        purpose: purpose.trim() || "Accelerate engineering delivery cleanly.",
        job: job.trim() || "Write tested, well-typed code and open clean PRs.",
        kpis: kpisText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        boundaries: boundariesText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      },
    });
    router.push(`/app/agents/${id}`);
  };

  const handleCreateDept = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptName.trim() || !deptPurpose.trim()) return;
    const id = createDepartment({
      name: deptName.trim(),
      purpose: deptPurpose.trim(),
      monthlyBudgetUsd: Number(deptBudget) || 300,
      tokenLimit: Number(deptTokenCap) || 900_000,
    });
    router.push(`/app/departments/${id}`);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Create Agent or Department</h1>
          <p className="text-xs text-muted-foreground">
            Define an explicit Agent Brief (Purpose, Job, KPIs, Boundaries) so HR & Jarvis can score performance automatically.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-border bg-card p-1">
          <button
            type="button"
            onClick={() => setMode("agent")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              mode === "agent" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Bot className="h-3.5 w-3.5" /> Hire Agent
          </button>
          <button
            type="button"
            onClick={() => setMode("department")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
              mode === "department" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Building2 className="h-3.5 w-3.5" /> Create Department
          </button>
        </div>
      </div>

      {mode === "department" ? (
        <Card>
          <CardHeader>
            <CardTitle>New Virtual Department</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateDept} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="wiz-dept-name">
                  Department Name
                </label>
                <Input
                  id="wiz-dept-name"
                  required
                  placeholder="e.g. AI Research, Mobile Studio, Security"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" htmlFor="wiz-dept-purpose">
                  Department Purpose
                </label>
                <Textarea
                  id="wiz-dept-purpose"
                  required
                  placeholder="Describe the outcomes and repos this department owns..."
                  value={deptPurpose}
                  onChange={(e) => setDeptPurpose(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="wiz-dept-usd">
                    Monthly Budget (USD)
                  </label>
                  <Input
                    id="wiz-dept-usd"
                    type="number"
                    min={50}
                    value={deptBudget}
                    onChange={(e) => setDeptBudget(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="wiz-dept-tok">
                    Daily Token Limit
                  </label>
                  <Input
                    id="wiz-dept-tok"
                    type="number"
                    min={100000}
                    step={50000}
                    value={deptTokenCap}
                    onChange={(e) => setDeptTokenCap(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit">
                  Create Department Room <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="border-b border-border pb-4">
            <div className="flex items-center justify-between">
              <CardTitle>Hire AI Agent — Step {step} of 3</CardTitle>
              <div className="flex items-center gap-1.5 text-[11px]">
                {[
                  { n: 1, label: "1. Agent Brief" },
                  { n: 2, label: "2. Model & Tools" },
                  { n: 3, label: "3. Final Review" },
                ].map((s) => (
                  <Badge key={s.n} variant={step === s.n ? "default" : step > s.n ? "green" : "outline"}>
                    {s.label}
                  </Badge>
                ))}
              </div>
            </div>
          </CardHeader>

          <CardContent className="pt-5 space-y-5">
            {step === 1 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-name">
                      Agent Name
                    </label>
                    <Input
                      id="ag-name"
                      placeholder="e.g. Kai Takahashi"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-role">
                      Role Title
                    </label>
                    <Input
                      id="ag-role"
                      placeholder="e.g. Senior Performance Engineer"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-dept">
                      Department
                    </label>
                    <Select
                      id="ag-dept"
                      value={departmentId}
                      onChange={(e) => setDepartmentId(e.target.value)}
                      className="w-full"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-level">
                      Seniority Level
                    </label>
                    <Select
                      id="ag-level"
                      value={level}
                      onChange={(e) => setLevel(e.target.value as AgentLevel)}
                      className="w-full"
                    >
                      <option value="Junior">Junior</option>
                      <option value="Senior">Senior</option>
                      <option value="Lead">Lead</option>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="ag-purpose">
                    Purpose (Why am I creating this agent?)
                  </label>
                  <Textarea
                    id="ag-purpose"
                    placeholder="e.g. Eliminate frontend bundle regressions and keep Lighthouse >= 96 across releases."
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="ag-job">
                    Job Description (Daily responsibilities)
                  </label>
                  <Textarea
                    id="ag-job"
                    placeholder="e.g. Profile Next.js routes, optimize images & queries, open benchmarked PRs."
                    value={job}
                    onChange={(e) => setJob(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-kpis">
                      Success Criteria / KPIs (one per line)
                    </label>
                    <Textarea id="ag-kpis" value={kpisText} onChange={(e) => setKpisText(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-bounds">
                      Boundaries — What NOT to do (one per line)
                    </label>
                    <Textarea id="ag-bounds" value={boundariesText} onChange={(e) => setBoundariesText(e.target.value)} />
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button onClick={() => setStep(2)}>
                    Continue to Model & Tools <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-model">
                      Primary LLM Model
                    </label>
                    <Select
                      id="ag-model"
                      value={model}
                      onChange={(e) => setModel(e.target.value as ModelId)}
                      className="w-full"
                    >
                      <option value="claude-sonnet-4">claude-sonnet-4 (Recommended default · Anthropic)</option>
                      <option value="claude-opus-4">claude-opus-4 (Complex architecture / security · Anthropic)</option>
                      <option value="gpt-4.1">gpt-4.1 (General purpose · OpenAI Codex)</option>
                      <option value="gemini-2.5-pro">gemini-2.5-pro (Long-context repos · Google)</option>
                      <option value="claude-haiku-3.5">claude-haiku-3.5 (Fast / FinOps · Anthropic)</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ag-credential-source">
                      Credential Source
                    </label>
                    <Select
                      id="ag-credential-source"
                      value={credentialSource}
                      onChange={(e) => setCredentialSource(e.target.value as CredentialSource)}
                      className="w-full"
                    >
                      <option value="auto">Auto / Workspace Default</option>
                      <option value="cli_session">CLI Subscription Session (Flat allowance)</option>
                      <option value="api_key">API Key (Direct BYOK metered credits)</option>
                    </Select>
                  </div>
                </div>

                {/* Live Credential Source Notice */}
                <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">Quota & Billing Mode:</span>
                    <Badge
                      variant={
                        credentialSource === "cli_session"
                          ? "blue"
                          : credentialSource === "api_key"
                          ? "purple"
                          : "outline"
                      }
                    >
                      {credentialSource === "cli_session"
                        ? "CLI Subscription Quota"
                        : credentialSource === "api_key"
                        ? "BYOK Metered API Key"
                        : "Auto Workspace Default"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {credentialSource === "cli_session" &&
                      "Runs the official unmodified CLI session inside this agent's sandbox. Consumes flat subscription quota with $0 direct token charge."}
                    {credentialSource === "api_key" &&
                      "Uses your encrypted KMS API key directly. Usage will be metered and billed to your provider account with zero markup."}
                    {credentialSource === "auto" &&
                      "Defaults to an active CLI subscription session if connected; otherwise falls back to your stored API key."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="ag-cap">
                    Daily Token Limit
                  </label>
                  <Input
                    id="ag-cap"
                    type="number"
                    min={50000}
                    step={50000}
                    value={tokenLimit}
                    onChange={(e) => setTokenLimit(e.target.value)}
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium">Permitted Sandbox Tools</p>
                  <div className="flex flex-wrap gap-2">
                    {AVAILABLE_TOOLS.map((t) => {
                      const active = tools.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => toggleTool(t)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {active ? "✓ " : "+ "}
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {skills.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium">Assigned SKILL.md Capabilities (Optional)</p>
                    <div className="flex flex-wrap gap-2">
                      {skills
                        .filter((sk) => sk.securityStatus === "verified")
                        .map((sk) => {
                          const active = selectedSkillIds.includes(sk.id);
                          return (
                            <button
                              key={sk.id}
                              type="button"
                              onClick={() =>
                                setSelectedSkillIds((prev) =>
                                  prev.includes(sk.id) ? prev.filter((x) => x !== sk.id) : [...prev, sk.id]
                                )
                              }
                              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                                active
                                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "border-border bg-card text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {active ? "✓ " : "+ "}
                              {sk.name}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                <div className="flex justify-between">
                  <Button variant="outline" onClick={() => setStep(1)}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <Button onClick={() => setStep(3)}>
                    Final Review <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-base font-bold">{name || "Nova Agent"}</p>
                      <p className="text-muted-foreground">
                        {role || "Software Engineer"} · {level} ·{" "}
                        {departments.find((d) => d.id === departmentId)?.name}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline" className="font-mono">
                        {model} · {(Number(tokenLimit) / 1000).toFixed(0)}K tok/day
                      </Badge>
                      <Badge
                        variant={
                          credentialSource === "cli_session"
                            ? "blue"
                            : credentialSource === "api_key"
                            ? "purple"
                            : "outline"
                        }
                      >
                        {credentialSource === "cli_session"
                          ? "CLI Subscription"
                          : credentialSource === "api_key"
                          ? "API Key"
                          : "Auto Routing"}
                      </Badge>
                    </div>
                  </div>

                  <div>
                    <span className="font-semibold">Purpose: </span>
                    <span className="text-muted-foreground">{purpose || "Accelerate engineering delivery cleanly."}</span>
                  </div>
                  <div>
                    <span className="font-semibold">Job: </span>
                    <span className="text-muted-foreground">{job || "Write tested, well-typed code and open clean PRs."}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <p className="font-semibold text-emerald-700 dark:text-emerald-300">KPIs</p>
                      <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                        {kpisText.split("\n").filter(Boolean).map((k, i) => (
                          <li key={i}>{k}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="font-semibold text-rose-700 dark:text-rose-300">Boundaries</p>
                      <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                        {boundariesText.split("\n").filter(Boolean).map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {tools.map((t) => (
                      <Badge key={t} variant="secondary">
                        {t}
                      </Badge>
                    ))}
                  </div>
                </div>

                <div className="flex justify-between">
                  <Button variant="outline" onClick={() => setStep(2)}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <Button variant="success" onClick={handleHireAgent}>
                    <CheckCircle2 className="h-4 w-4" /> Provision & Hire Agent
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
