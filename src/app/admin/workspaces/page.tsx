"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Search, PauseCircle, PlayCircle, Trash2, Sliders, Eraser } from "lucide-react";
import { Badge, Button, Card, CardContent, Input, Progress, Select } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";

interface AdminWorkspaceRow {
  id: string;
  name: string;
  ownerEmail: string;
  plan: "Free" | "Pro" | "Team";
  status: "active" | "suspended" | "paused";
  storageUsedGb: number;
  storageQuotaGb: number;
  agentsCount: number;
  maxAgents: number;
  monthlySandboxCap: number;
  builtInVoiceOverride: "inherit" | "enabled" | "disabled";
  builtInVoiceCharsUsed: number;
  activeSandboxes: number;
  githubConnected: boolean;
  discordConnected: boolean;
  createdAt: string;
}

export default function AdminWorkspacesPage() {
  const [rows, setRows] = useState<AdminWorkspaceRow[]>([]);
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState("all");
  const [editing, setEditing] = useState<AdminWorkspaceRow | null>(null);
  const [planDraft, setPlanDraft] = useState<"Free" | "Pro" | "Team">("Team");
  const [storageDraft, setStorageDraft] = useState("100");
  const [agentsDraft, setAgentsDraft] = useState("60");
  const [sandboxCapDraft, setSandboxCapDraft] = useState("500");
  const [voiceOverrideDraft, setVoiceOverrideDraft] = useState<"inherit" | "enabled" | "disabled">("inherit");
  const [resetVoiceDraft, setResetVoiceDraft] = useState(false);

  const load = async () => {
    const res = await fetch("/api/admin/workspaces");
    if (res.ok) {
      const data = (await res.json()) as { workspaces: AdminWorkspaceRow[] };
      setRows(data.workspaces);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(
    () =>
      rows.filter((w) => {
        if (planFilter !== "all" && w.plan !== planFilter) return false;
        if (search && !`${w.name} ${w.ownerEmail}`.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      }),
    [rows, search, planFilter]
  );

  const openQuotaModal = (w: AdminWorkspaceRow) => {
    setEditing(w);
    setPlanDraft(w.plan);
    setStorageDraft(String(w.storageQuotaGb));
    setAgentsDraft(String(w.maxAgents));
    setSandboxCapDraft(String(w.monthlySandboxCap));
    setVoiceOverrideDraft(w.builtInVoiceOverride || "inherit");
    setResetVoiceDraft(false);
  };

  const saveQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    await fetch(`/api/admin/workspaces/${editing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan: planDraft,
        storageQuotaGb: Number(storageDraft) || editing.storageQuotaGb,
        maxAgents: Number(agentsDraft) || editing.maxAgents,
        monthlySandboxCap: Number(sandboxCapDraft) || editing.monthlySandboxCap,
        builtInVoiceOverride: voiceOverrideDraft,
        resetVoiceCounter: resetVoiceDraft,
      }),
    });
    setEditing(null);
    void load();
  };

  const toggleSuspend = async (w: AdminWorkspaceRow) => {
    const nextStatus = w.status === "suspended" ? "active" : "suspended";
    await fetch(`/api/admin/workspaces/${w.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    void load();
  };

  const forceCleanup = async (w: AdminWorkspaceRow) => {
    await fetch(`/api/admin/workspaces/${w.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ forceSandboxCleanup: true }),
    });
    void load();
  };

  const deleteWs = async (w: AdminWorkspaceRow) => {
    if (!window.confirm(`Hard-delete workspace "${w.name}" and cascade all its MySQL records?`)) return;
    await fetch(`/api/admin/workspaces/${w.id}`, { method: "DELETE" });
    void load();
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Companies / Workspaces</h1>
          <p className="text-xs text-muted-foreground">
            Manage subscription plans, storage/agent quotas, suspensions, and orphaned sandbox cleanups.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company or owner..."
              className="h-8 pl-8 text-xs w-56"
            />
          </div>
          <Select value={planFilter} onChange={(e) => setPlanFilter(e.target.value)} className="h-8 text-xs">
            <option value="all">All Plans</option>
            <option value="Free">Free</option>
            <option value="Pro">Pro</option>
            <option value="Team">Team</option>
          </Select>
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Company</th>
                <th className="px-4 py-3">Plan &amp; Status</th>
                <th className="px-4 py-3">Storage</th>
                <th className="px-4 py-3">Agents</th>
                <th className="px-4 py-3">Integrations</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((w) => (
                <tr key={w.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <p className="font-semibold">{w.name}</p>
                    <p className="text-[11px] text-muted-foreground">{w.ownerEmail}</p>
                  </td>
                  <td className="px-4 py-3 space-x-1.5">
                    <Badge variant="outline">{w.plan}</Badge>
                    <Badge variant={w.status === "active" ? "green" : w.status === "suspended" ? "red" : "yellow"}>
                      {w.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 min-w-[140px]">
                    <div className="flex justify-between text-[11px]">
                      <span>{w.storageUsedGb} GB</span>
                      <span className="text-muted-foreground">/ {w.storageQuotaGb} GB</span>
                    </div>
                    <Progress value={(w.storageUsedGb / Math.max(1, w.storageQuotaGb)) * 100} className="mt-1 h-1.5" />
                  </td>
                  <td className="px-4 py-3 font-mono">
                    {w.agentsCount} / {w.maxAgents}
                  </td>
                  <td className="px-4 py-3 space-x-1">
                    <Badge variant={w.githubConnected ? "green" : "grey"} className="text-[10px]">GH</Badge>
                    <Badge variant={w.discordConnected ? "green" : "grey"} className="text-[10px]">Discord</Badge>
                    <Badge
                      variant={
                        w.builtInVoiceOverride === "enabled"
                          ? "green"
                          : w.builtInVoiceOverride === "disabled"
                          ? "red"
                          : "outline"
                      }
                      className="text-[10px]"
                    >
                      Voice: {w.builtInVoiceOverride}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1">
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => openQuotaModal(w)}>
                      <Sliders className="h-3 w-3" /> Plan/Quotas
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void toggleSuspend(w)}>
                      {w.status === "suspended" ? <PlayCircle className="h-3 w-3" /> : <PauseCircle className="h-3 w-3" />}
                      {w.status === "suspended" ? "Unsuspend" : "Suspend"}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => void forceCleanup(w)} title="Force Sandbox Cleanup">
                      <Eraser className="h-3 w-3" />
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-600" onClick={() => void deleteWs(w)} title="Delete Workspace">
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Dialog open={!!editing} onClose={() => setEditing(null)} title={`Override Plan & Quotas — ${editing?.name}`}>
        <form onSubmit={saveQuota} className="space-y-3.5 text-xs">
          <div className="space-y-1">
            <label className="font-medium">Subscription Plan</label>
            <Select value={planDraft} onChange={(e) => setPlanDraft(e.target.value as "Free" | "Pro" | "Team")} className="w-full">
              <option value="Free">Free</option>
              <option value="Pro">Pro</option>
              <option value="Team">Team</option>
            </Select>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label className="font-medium">Storage Quota (GB)</label>
              <Input type="number" value={storageDraft} onChange={(e) => setStorageDraft(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Max Agents</label>
              <Input type="number" value={agentsDraft} onChange={(e) => setAgentsDraft(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="font-medium">Sandbox Cap / mo</label>
              <Input type="number" value={sandboxCapDraft} onChange={(e) => setSandboxCapDraft(e.target.value)} />
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
            <label className="font-semibold">Built-in Platform Voice Override</label>
            <Select
              value={voiceOverrideDraft}
              onChange={(e) => setVoiceOverrideDraft(e.target.value as "inherit" | "enabled" | "disabled")}
              className="w-full"
            >
              <option value="inherit">Inherit Plan Default</option>
              <option value="enabled">Force Enable Built-in Voice</option>
              <option value="disabled">Force Disable Built-in Voice</option>
            </Select>
            <label className="flex items-center gap-2 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={resetVoiceDraft}
                onChange={(e) => setResetVoiceDraft(e.target.checked)}
              />
              Reset monthly voice character counter ({editing?.builtInVoiceCharsUsed ?? 0} chars used)
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit">Save Overrides</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
