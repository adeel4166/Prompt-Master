"use client";

import React, { useEffect, useState } from "react";
import {
  Wrench,
  Terminal,
  ShieldCheck,
  ShieldAlert,
  Plus,
  Trash2,
  Users,
  Sparkles,
  CheckCircle2,
  FileCode2,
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
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { AgentAvatar } from "@/components/ui/status-ui";
import { Dialog } from "@/components/ui/dialog";
import type { SkillCategory, WorkspaceSkillSummary } from "@/lib/types";

interface CuratedSkill {
  slug: string;
  name: string;
  description: string;
  category: SkillCategory;
  requiredTools: string[];
  version: string;
  skillMarkdown: string;
}

export default function SkillsLibraryPage() {
  const agents = useWorkspaceStore((s) => s.agents);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);

  const [tab, setTab] = useState<"installed" | "marketplace" | "create">("installed");
  const [skills, setSkills] = useState<WorkspaceSkillSummary[]>([]);
  const [marketplace, setMarketplace] = useState<CuratedSkill[]>([]);
  const [importRef, setImportRef] = useState("");
  const [importing, setImporting] = useState(false);

  // Create Custom SKILL.md form
  const [customName, setCustomName] = useState("");
  const [customCategory, setCustomCategory] = useState<SkillCategory>("engineering");
  const [customMarkdown, setCustomMarkdown] = useState(
    `---\nname: Custom Engineering Skill\ndescription: Concise description injected into Layer 3 (~30 tokens).\n---\n\n# Instructions\n- Add deterministic step-by-step guidance here.\n`
  );

  // Assign to Agents modal & Preview modal
  const [assignTarget, setAssignTarget] = useState<WorkspaceSkillSummary | null>(null);
  const [previewTarget, setPreviewTarget] = useState<WorkspaceSkillSummary | null>(null);

  const loadSkills = async () => {
    const res = await fetch("/api/skills");
    if (res.ok) {
      const data = (await res.json()) as { skills: WorkspaceSkillSummary[]; marketplace: CuratedSkill[] };
      setSkills(data.skills);
      setMarketplace(data.marketplace);
    }
  };

  useEffect(() => {
    void loadSkills();
  }, []);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importRef.trim()) return;
    setImporting(true);
    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "import", sourceRef: importRef.trim() }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      scan?: { status: string; findings: string[] };
      approvalId?: string;
    };
    setImporting(false);
    if (!res.ok) {
      pushToast({ title: "Import Failed", description: data.error, variant: "destructive" });
      return;
    }
    setImportRef("");
    pushToast({
      title: data.scan?.status === "verified" ? "Skill Imported & Verified" : "Skill Imported — Needs Review",
      description: data.approvalId
        ? `Security scanner flagged findings; Approval ${data.approvalId} created.`
        : "Ready to assign to agents and materialize into .agents/skills/.",
      variant: data.scan?.status === "verified" ? "success" : "warning",
    });
    await loadSkills();
    void refreshWorkspaceLive();
  };

  const installMarketplaceSkill = async (slug: string) => {
    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "marketplace", slug }),
    });
    if (res.ok) {
      pushToast({ title: "Skill Installed", description: `${slug} added to workspace library.`, variant: "success" });
      await loadSkills();
      void refreshWorkspaceLive();
    }
  };

  const createCustomSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customMarkdown.trim()) return;
    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "custom",
        name: customName.trim(),
        category: customCategory,
        skillMarkdown: customMarkdown,
      }),
    });
    if (res.ok) {
      pushToast({ title: "Custom Skill Created", description: `${customName} saved & security-scanned.`, variant: "success" });
      setCustomName("");
      setTab("installed");
      await loadSkills();
      void refreshWorkspaceLive();
    }
  };

  const toggleAgentAssignment = async (skill: WorkspaceSkillSummary, agentId: string) => {
    const currentlyAssigned = skill.assignedAgentIds.includes(agentId);
    const res = await fetch(`/api/agents/${agentId}/skills`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillId: skill.id, enabled: !currentlyAssigned, remove: currentlyAssigned }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      pushToast({ title: "Assignment Blocked", description: data.error, variant: "destructive" });
      return;
    }
    await loadSkills();
    setAssignTarget((prev) =>
      prev
        ? {
            ...prev,
            assignedAgentIds: currentlyAssigned
              ? prev.assignedAgentIds.filter((id) => id !== agentId)
              : [...prev.assignedAgentIds, agentId],
          }
        : null
    );
    void refreshWorkspaceLive();
  };

  const deleteSkill = async (id: string) => {
    await fetch(`/api/skills/${id}`, { method: "DELETE" });
    pushToast({ title: "Skill Deleted", variant: "warning" });
    await loadSkills();
    void refreshWorkspaceLive();
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">Agent Skills Library &amp; Marketplace</h1>
            <Badge variant="outline" className="font-mono text-[10px]">SKILL.md Standard</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Compatible with Claude Code, Codex CLI, and Gemini CLI — materialized into{" "}
            <code className="font-mono">.agents/skills/&lt;slug&gt;/SKILL.md</code> with ~30-token progressive disclosure.
          </p>
        </div>
      </div>

      {/* Quick CLI / GitHub Import Bar */}
      <Card className="border-primary/25 bg-primary/[0.03]">
        <CardContent className="p-4">
          <form onSubmit={handleImport} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 text-xs font-semibold shrink-0">
              <Terminal className="h-4 w-4 text-primary" />
              <span>Quick CLI / GitHub Import:</span>
            </div>
            <Input
              value={importRef}
              onChange={(e) => setImportRef(e.target.value)}
              placeholder="npx skills add owner/repo --skill my-skill  OR  https://github.com/org/repo/blob/main/SKILL.md"
              className="font-mono text-xs flex-1"
            />
            <Button type="submit" size="sm" disabled={importing}>
              <Plus className="h-3.5 w-3.5" /> {importing ? "Scanning & Importing..." : "Import & Scan"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-border bg-card p-1 text-xs">
        {(
          [
            { id: "installed", label: `Installed Workspace Skills (${skills.length})` },
            { id: "marketplace", label: `Curated Marketplace (${marketplace.length})` },
            { id: "create", label: "Create Custom Skill" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3.5 py-1.5 font-medium transition-colors ${
              tab === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Installed Workspace Skills */}
      {tab === "installed" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {skills.map((sk) => {
            const indexTokens = Math.max(15, Math.ceil((sk.slug.length + sk.description.length) / 4));
            const assignedAgents = agents.filter((a) => sk.assignedAgentIds.includes(a.id));
            return (
              <Card key={sk.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <CardTitle className="text-sm truncate flex items-center gap-1.5">
                        <Wrench className="h-3.5 w-3.5 text-primary shrink-0" />
                        {sk.name}
                      </CardTitle>
                      <p className="font-mono text-[10px] text-muted-foreground">{sk.slug} · v{sk.version}</p>
                    </div>
                    <Badge
                      variant={
                        sk.securityStatus === "verified"
                          ? "green"
                          : sk.securityStatus === "review_required"
                          ? "yellow"
                          : "red"
                      }
                      className="text-[10px] shrink-0"
                    >
                      {sk.securityStatus === "verified" ? (
                        <><ShieldCheck className="h-3 w-3 mr-0.5" /> Verified</>
                      ) : (
                        <><ShieldAlert className="h-3 w-3 mr-0.5" /> {sk.securityStatus.replace("_", " ")}</>
                      )}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <p className="text-muted-foreground line-clamp-2">{sk.description}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <Badge variant="outline" className="capitalize">{sk.category}</Badge>
                    <span className="font-mono text-muted-foreground">~{indexTokens} tok index</span>
                  </div>

                  {/* Assigned Agent Avatars */}
                  <div className="flex items-center justify-between pt-2 border-t border-border">
                    <div className="flex items-center -space-x-1.5">
                      {assignedAgents.slice(0, 4).map((ag) => (
                        <div key={ag.id} title={ag.name}>
                          <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} size="sm" />
                        </div>
                      ))}
                      {assignedAgents.length === 0 && (
                        <span className="text-[11px] text-muted-foreground">Unassigned</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setPreviewTarget(sk)}>
                        <FileCode2 className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setAssignTarget(sk)}>
                        <Users className="h-3 w-3" /> Assign ({assignedAgents.length})
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 px-2 text-rose-600" onClick={() => void deleteSkill(sk.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Tab 2: Curated Marketplace */}
      {tab === "marketplace" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {marketplace.map((m) => {
            const alreadyInstalled = skills.some((s) => s.slug === m.slug);
            return (
              <Card key={m.slug} className="flex flex-col justify-between p-4 space-y-3 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-primary" /> {m.name}
                    </span>
                    <Badge variant="green" className="text-[10px]">Verified</Badge>
                  </div>
                  <p className="font-mono text-[10px] text-muted-foreground">{m.slug}</p>
                  <p className="text-muted-foreground">{m.description}</p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-border">
                  <Badge variant="outline" className="capitalize">{m.category}</Badge>
                  <Button
                    size="sm"
                    variant={alreadyInstalled ? "outline" : "default"}
                    disabled={alreadyInstalled}
                    className="h-7 text-[11px]"
                    onClick={() => void installMarketplaceSkill(m.slug)}
                  >
                    {alreadyInstalled ? (
                      <><CheckCircle2 className="h-3 w-3" /> Installed</>
                    ) : (
                      <><Plus className="h-3 w-3" /> 1-Click Install</>
                    )}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Tab 3: Create Custom Skill */}
      {tab === "create" && (
        <Card>
          <CardHeader><CardTitle className="text-base">Create Custom SKILL.md</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={createCustomSkill} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium">Skill Name</label>
                  <Input required value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Stripe Billing Guardrails" />
                </div>
                <div className="space-y-1">
                  <label className="font-medium">Category</label>
                  <Select value={customCategory} onChange={(e) => setCustomCategory(e.target.value as SkillCategory)} className="w-full">
                    <option value="engineering">Engineering</option>
                    <option value="qa">QA</option>
                    <option value="security">Security</option>
                    <option value="devops">DevOps</option>
                    <option value="design">Design</option>
                    <option value="custom">Custom</option>
                  </Select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-medium">SKILL.md Content (YAML Frontmatter + Markdown Instructions)</label>
                <Textarea
                  required
                  rows={12}
                  value={customMarkdown}
                  onChange={(e) => setCustomMarkdown(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit">Scan Security &amp; Save Skill</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Assign to Agents Modal */}
      <Dialog
        open={!!assignTarget}
        onClose={() => setAssignTarget(null)}
        title={`Assign "${assignTarget?.name}" to Agents`}
        description="Enabled skills are injected into Layer 3 (~30 tokens) and materialized to .agents/skills/<slug>/SKILL.md inside each sandbox."
      >
        <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
          {assignTarget &&
            agents.map((ag) => {
              const assigned = assignTarget.assignedAgentIds.includes(ag.id);
              return (
                <div key={ag.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                  <div className="flex items-center gap-2">
                    <AgentAvatar initials={ag.avatarInitials} color={ag.avatarColor} status={ag.status} size="sm" />
                    <div>
                      <p className="font-semibold">{ag.name}</p>
                      <p className="text-[11px] text-muted-foreground">{ag.role}</p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant={assigned ? "success" : "outline"}
                    className="h-7 text-[11px]"
                    onClick={() => void toggleAgentAssignment(assignTarget, ag.id)}
                  >
                    {assigned ? "Enabled ✓" : "Assign"}
                  </Button>
                </div>
              );
            })}
        </div>
      </Dialog>

      {/* SKILL.md Inspector Modal */}
      <Dialog
        open={!!previewTarget}
        onClose={() => setPreviewTarget(null)}
        title={`${previewTarget?.name} (SKILL.md)`}
      >
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/40 p-4 font-mono text-xs">
          {previewTarget?.skillMarkdown}
        </pre>
      </Dialog>
    </div>
  );
}
