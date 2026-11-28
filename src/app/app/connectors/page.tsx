"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Plug,
  CheckCircle2,
  ShieldCheck,
  RefreshCw,
  Plus,
  Trash2,
  Sliders,
  Database,
  Globe,
  Info,
  ExternalLink,
  Server,
  Lock,
  Activity,
  Bot,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { formatRelativeTime } from "@/lib/utils";
import type { ConnectorCategory, ConnectorSlug, DiscoveredToolJson, ScopeDecision } from "@/lib/server/schema";

interface LiveConnectorItem {
  id: string;
  slug: ConnectorSlug;
  name: string;
  category: ConnectorCategory;
  authType: string;
  status: "connected" | "disconnected" | "error";
  maskedPreview: string | null;
  scopeMatrix: Record<string, ScopeDecision>;
  discoveredTools: DiscoveredToolJson[];
  lastSyncAt: string | null;
  assignedAgentIds: string[];
  agentPermissions: {
    agentId: string;
    enabled: boolean;
    allowedScopes: string[];
  }[];
}

interface CatalogItem {
  slug: ConnectorSlug;
  name: string;
  category: ConnectorCategory;
  authType: string;
  description: string;
  credentialLabel: string;
  credentialPlaceholder: string;
  guideUrl: string;
  guideSteps: string[];
  defaultTools: DiscoveredToolJson[];
  defaultScopeMatrix: Record<string, ScopeDecision>;
}

interface AgentLite {
  id: string;
  name: string;
  role: string;
  status: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  all: "All Integrations",
  core: "Core Software House",
  devops_qa: "DevOps & QA",
  database: "Read-Only Databases",
};

export default function ConnectorsPage() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [loading, setLoading] = useState(true);
  const [connectors, setConnectors] = useState<LiveConnectorItem[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [agents, setAgents] = useState<AgentLite[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [pingingId, setPingingId] = useState<string | null>(null);

  // Connect Built-in Modal
  const [connectTarget, setConnectTarget] = useState<CatalogItem | null>(null);
  const [connectSecret, setConnectSecret] = useState("");
  const [connectAgents, setConnectAgents] = useState<string[]>([]);
  const [showGuide, setShowGuide] = useState(false);
  const [savingConnect, setSavingConnect] = useState(false);

  // Custom MCP Modal
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [customAuth, setCustomAuth] = useState("");
  const [savingCustom, setSavingCustom] = useState(false);

  // Configure Scopes & Agents Modal
  const [configTarget, setConfigTarget] = useState<LiveConnectorItem | null>(null);
  const [draftMatrix, setDraftMatrix] = useState<Record<string, ScopeDecision>>({});
  const [draftAgentPerms, setDraftAgentPerms] = useState<
    Record<string, { enabled: boolean; allowedScopes: string[] }>
  >({});
  const [rotateSecret, setRotateSecret] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch("/api/connectors");
      if (!res.ok) return;
      const data = (await res.json()) as {
        connectors: LiveConnectorItem[];
        catalog: CatalogItem[];
        agents: AgentLite[];
      };
      setConnectors(data.connectors ?? []);
      setCatalog(data.catalog ?? []);
      setAgents(data.agents ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeConnectors = connectors.filter((c) => c.status === "connected");
  const customMcpConnectors = connectors.filter((c) => c.slug === "custom_mcp");
  const connectedSlugs = new Set(activeConnectors.map((c) => c.slug));

  const openConfigureModal = (conn: LiveConnectorItem) => {
    setConfigTarget(conn);
    setDraftMatrix({ ...conn.scopeMatrix });
    const permMap: Record<string, { enabled: boolean; allowedScopes: string[] }> = {};
    for (const ag of agents) {
      const existing = conn.agentPermissions.find((p) => p.agentId === ag.id);
      permMap[ag.id] = {
        enabled: existing?.enabled ?? false,
        allowedScopes: existing?.allowedScopes ?? conn.discoveredTools.map((t) => t.name),
      };
    }
    setDraftAgentPerms(permMap);
    setRotateSecret("");
  };

  const handleConnectCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectTarget) return;
    setSavingConnect(true);
    try {
      const res = await fetch("/api/connectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: connectTarget.slug,
          name: connectTarget.name,
          configSecret: connectSecret.trim() || undefined,
          assignAgentIds: connectAgents,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Connection failed");
      pushToast({
        title: `${connectTarget.name} Connected`,
        description: data.note || "Encrypted with AES-256-GCM and ready for agents.",
        variant: "success",
      });
      setConnectTarget(null);
      setConnectSecret("");
      setConnectAgents([]);
      setShowGuide(false);
      await loadData();
    } catch (err) {
      pushToast({ title: "Connection failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingConnect(false);
    }
  };

  const handleAddCustomMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim() || !customUrl.trim()) return;
    setSavingCustom(true);
    try {
      const res = await fetch("/api/connectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: "custom_mcp",
          name: customName.trim(),
          serverUrl: customUrl.trim(),
          authHeader: customAuth.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to connect MCP server");
      pushToast({
        title: `${customName.trim()} MCP Connected`,
        description: data.note || "Tools discovered via MCP handshake.",
        variant: "success",
      });
      setCustomModalOpen(false);
      setCustomName("");
      setCustomUrl("");
      setCustomAuth("");
      await loadData();
    } catch (err) {
      pushToast({ title: "Custom MCP Error", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingCustom(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!configTarget) return;
    setSavingConfig(true);
    try {
      const agentAssignments = Object.entries(draftAgentPerms).map(([agentId, cfg]) => ({
        agentId,
        enabled: cfg.enabled,
        allowedScopes: cfg.allowedScopes,
      }));
      const res = await fetch(`/api/connectors/${configTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scopeMatrix: draftMatrix,
          agentAssignments,
          configSecret: rotateSecret.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update connector");
      pushToast({
        title: `${configTarget.name} Updated`,
        description: "Scope matrix and agent permissions saved to MySQL.",
        variant: "success",
      });
      setConfigTarget(null);
      await loadData();
    } catch (err) {
      pushToast({ title: "Update failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestPing = async (conn: LiveConnectorItem) => {
    setPingingId(conn.id);
    try {
      const res = await fetch("/api/connectors/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectorId: conn.id }),
      });
      const data = (await res.json()) as { ok: boolean; latencyMs?: number; detail?: string; error?: string };
      pushToast({
        title: data.ok ? `${conn.name} Healthy (${data.latencyMs ?? 0}ms)` : `${conn.name} Ping Failed`,
        description: data.detail || data.error || "Health check completed.",
        variant: data.ok ? "success" : "destructive",
      });
      await loadData();
    } finally {
      setPingingId(null);
    }
  };

  const handleDisconnect = async (conn: LiveConnectorItem) => {
    const res = await fetch(`/api/connectors/${conn.id}`, { method: "DELETE" });
    if (res.ok) {
      pushToast({
        title: `${conn.name} Disconnected`,
        description: "Encrypted credentials wiped and logged to Audit Trail.",
        variant: "default",
      });
      await loadData();
    }
  };

  const filteredCatalog = catalog.filter((c) => categoryFilter === "all" || c.category === categoryFilter);

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">Enterprise Connectors & Universal MCP</h1>
            <Badge variant="green">Zero-Secret Bridge</Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Connect GitHub, Linear, Jira, Figma, Read-Only Databases, and any remote Model Context Protocol (MCP) server with per-agent firewall scopes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="blue">{activeConnectors.length} Active</Badge>
          <Badge variant="purple">{customMcpConnectors.length} Custom MCP</Badge>
          <Button size="sm" onClick={() => setCustomModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add Custom MCP Server
          </Button>
        </div>
      </div>

      {/* Zero-Secret Security Callout */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-4 py-3 text-xs">
        <div className="flex items-center gap-2.5">
          <Lock className="h-4 w-4 text-emerald-500 shrink-0" />
          <span>
            <strong>Zero-Secret Sandbox Isolation:</strong> Connector tokens are encrypted with{" "}
            <code className="font-mono">AES-256-GCM</code> (workspace AAD). Sandboxes receive only a tool manifest—raw credentials never enter prompts or container logs.
          </span>
        </div>
        <Link href="/app/audit" className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline">
          View Audit Logs →
        </Link>
      </div>

      {/* SECTION 1: ACTIVE WORKSPACE CONNECTORS */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-500" />
            1. Active Workspace Connectors ({activeConnectors.length})
          </h2>
          <Button size="sm" variant="ghost" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>

        {activeConnectors.length === 0 && !loading ? (
          <Card className="p-8 text-center text-xs text-muted-foreground">
            No active connectors yet. Connect an integration from the catalog below or add a Custom MCP server.
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {activeConnectors.map((conn) => {
              const allowCount = Object.values(conn.scopeMatrix).filter((v) => v === "allow").length;
              const holdCount = Object.values(conn.scopeMatrix).filter((v) => v === "hold").length;
              const denyCount = Object.values(conn.scopeMatrix).filter((v) => v === "deny").length;
              const assignedAgents = agents.filter((a) => conn.assignedAgentIds.includes(a.id));

              return (
                <Card key={conn.id} className="flex flex-col justify-between p-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold truncate">{conn.name}</h3>
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {conn.slug}
                            </Badge>
                          </div>
                          <p className="font-mono text-[11px] text-muted-foreground truncate mt-0.5">
                            {conn.maskedPreview || "Encrypted in vault"}
                          </p>
                        </div>
                      </div>
                      <Badge variant="green" className="text-[10px] shrink-0">
                        Connected
                      </Badge>
                    </div>

                    {/* Scope Matrix Summary */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <Badge variant="green">{allowCount} Allow</Badge>
                      <Badge variant="yellow">{holdCount} Hold (Approval)</Badge>
                      <Badge variant="red">{denyCount} Deny</Badge>
                      <span className="text-muted-foreground ml-auto text-[10px]">
                        {conn.discoveredTools.length} tools ·{" "}
                        {conn.lastSyncAt ? `synced ${formatRelativeTime(conn.lastSyncAt)}` : "never synced"}
                      </span>
                    </div>

                    {/* Assigned Agents */}
                    <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-xs">
                      <span className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                        <Bot className="h-3.5 w-3.5 text-primary" /> Assigned Agents:
                      </span>
                      <div className="flex items-center gap-1">
                        {assignedAgents.length > 0 ? (
                          assignedAgents.slice(0, 4).map((ag) => (
                            <span
                              key={ag.id}
                              title={`${ag.name} (${ag.role})`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary border border-primary/25"
                            >
                              {ag.name
                                .split(" ")
                                .map((p) => p[0])
                                .join("")
                                .slice(0, 2)
                                .toUpperCase()}
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                            None assigned yet
                          </span>
                        )}
                        {assignedAgents.length > 4 && (
                          <span className="text-[10px] text-muted-foreground">+{assignedAgents.length - 4}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-border">
                    <Button size="sm" variant="outline" onClick={() => openConfigureModal(conn)}>
                      <Sliders className="h-3.5 w-3.5" /> Configure Scopes & Agents
                    </Button>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pingingId === conn.id}
                        onClick={() => void handleTestPing(conn)}
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${pingingId === conn.id ? "animate-spin" : ""}`} />
                        Test Ping
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => void handleDisconnect(conn)}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Disconnect
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: SOFTWARE HOUSE INTEGRATIONS CATALOG */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
            <Plug className="h-4 w-4 text-primary" />
            2. Software House Integrations Catalog
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategoryFilter(key)}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                  categoryFilter === key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredCatalog.map((item) => {
            const isConnected = connectedSlugs.has(item.slug);
            return (
              <Card key={item.slug} className="flex flex-col justify-between p-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {item.category === "database" ? (
                        <Database className="h-4 w-4 text-amber-500" />
                      ) : (
                        <Server className="h-4 w-4 text-primary" />
                      )}
                      <h3 className="text-sm font-bold">{item.name}</h3>
                    </div>
                    <Badge variant={isConnected ? "green" : "grey"} className="text-[10px]">
                      {isConnected ? "Connected" : item.authType.replace("_", " ")}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{item.description}</p>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {item.defaultTools.slice(0, 3).map((t) => (
                      <code
                        key={t.name}
                        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {t.name}
                      </code>
                    ))}
                  </div>
                </div>

                <div className="pt-3 mt-3 border-t border-border flex items-center justify-between">
                  <span className="text-[10px] text-muted-foreground">
                    {item.defaultTools.length} guarded tools
                  </span>
                  <Button
                    size="sm"
                    variant={isConnected ? "outline" : "default"}
                    onClick={() => {
                      setConnectTarget(item);
                      setConnectSecret("");
                      setConnectAgents(agents.slice(0, 2).map((a) => a.id));
                      setShowGuide(false);
                    }}
                  >
                    {isConnected ? "Reconnect / Rotate" : "Connect"}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      {/* SECTION 3: CUSTOM MCP SERVERS */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
            <Globe className="h-4 w-4 text-purple-500" />
            3. Universal Custom MCP Servers ({customMcpConnectors.length})
          </h2>
          <Button size="sm" variant="outline" onClick={() => setCustomModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add Custom MCP Server
          </Button>
        </div>

        {customMcpConnectors.length === 0 ? (
          <Card className="p-6 flex flex-col sm:flex-row items-center justify-between gap-4 border-dashed">
            <div className="space-y-1 text-center sm:text-left">
              <p className="text-sm font-semibold">Connect any remote Model Context Protocol (MCP) server</p>
              <p className="text-xs text-muted-foreground">
                Paste any SSE or Streamable HTTP MCP URL (Stripe, Notion, Supabase, internal company APIs). Tools are auto-discovered via{" "}
                <code className="font-mono">tools/list</code> and governed by your firewall Scope Matrix.
              </p>
            </div>
            <Button size="sm" onClick={() => setCustomModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add Custom MCP
            </Button>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {customMcpConnectors.map((mcp) => (
              <Card key={mcp.id} className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold">{mcp.name}</h3>
                    <p className="font-mono text-[11px] text-muted-foreground">{mcp.maskedPreview}</p>
                  </div>
                  <Badge variant="purple">{mcp.discoveredTools.length} MCP Tools</Badge>
                </div>
                <div className="space-y-1">
                  {mcp.discoveredTools.slice(0, 4).map((tool) => (
                    <div key={tool.name} className="flex items-center justify-between text-xs rounded bg-muted/40 px-2.5 py-1.5">
                      <code className="font-mono text-[11px]">{tool.name}</code>
                      <Badge
                        variant={
                          mcp.scopeMatrix[tool.name] === "allow"
                            ? "green"
                            : mcp.scopeMatrix[tool.name] === "hold"
                            ? "yellow"
                            : "red"
                        }
                      >
                        {mcp.scopeMatrix[tool.name] ?? "hold"}
                      </Badge>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-border">
                  <Button size="sm" variant="outline" onClick={() => openConfigureModal(mcp)}>
                    <Sliders className="h-3.5 w-3.5" /> Edit Tool Scopes
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void handleTestPing(mcp)}>
                    <RefreshCw className="h-3.5 w-3.5" /> Re-Discover
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* MODAL 1: CONNECT BUILT-IN CONNECTOR */}
      <Dialog
        open={Boolean(connectTarget)}
        onClose={() => setConnectTarget(null)}
        title={connectTarget ? `Connect ${connectTarget.name}` : "Connect"}
        description={connectTarget?.description}
      >
        {connectTarget && (
          <form onSubmit={(e) => void handleConnectCatalog(e)} className="space-y-4">
            {/* Interactive Info Guide */}
            <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-2">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-semibold text-primary"
              >
                <span className="flex items-center gap-1.5">
                  <Info className="h-3.5 w-3.5" /> How to get {connectTarget.name} credentials
                </span>
                <span>{showGuide ? "Hide" : "Show steps"}</span>
              </button>
              {showGuide && (
                <div className="space-y-1.5 pt-1 text-xs text-muted-foreground">
                  <ol className="list-decimal pl-4 space-y-1">
                    {connectTarget.guideSteps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                  <a
                    href={connectTarget.guideUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:underline font-medium pt-1"
                  >
                    Open {connectTarget.name} Developer Portal <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">{connectTarget.credentialLabel}</label>
              <Input
                type="password"
                value={connectSecret}
                onChange={(e) => setConnectSecret(e.target.value)}
                placeholder={connectTarget.credentialPlaceholder}
                required={connectTarget.category === "database"}
              />
              <p className="text-[11px] text-muted-foreground">
                Encrypted server-side with AES-256-GCM bound to your workspace ID.
              </p>
            </div>

            {/* Assign Initial Agents */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Grant Initial Access to Agents</label>
              <div className="max-h-36 overflow-y-auto rounded-lg border border-border p-2 space-y-1">
                {agents.map((ag) => {
                  const checked = connectAgents.includes(ag.id);
                  return (
                    <label key={ag.id} className="flex items-center gap-2 text-xs cursor-pointer py-1 px-1.5 rounded hover:bg-muted/50">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setConnectAgents((prev) =>
                            e.target.checked ? [...prev, ag.id] : prev.filter((id) => id !== ag.id)
                          )
                        }
                      />
                      <span className="font-medium">{ag.name}</span>
                      <span className="text-muted-foreground">({ag.role})</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setConnectTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingConnect}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {savingConnect ? "Verifying..." : `Connect ${connectTarget.name}`}
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      {/* MODAL 2: ADD CUSTOM MCP SERVER */}
      <Dialog
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        title="Add Custom MCP Server"
        description="Connect any remote SSE or Streamable HTTP Model Context Protocol server. Tools are auto-discovered on connect."
      >
        <form onSubmit={(e) => void handleAddCustomMcp(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold">Server Name</label>
            <Input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="e.g., Stripe Billing MCP or Internal CRM MCP"
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold">MCP Server URL (SSE / Streamable HTTP)</label>
            <Input
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://mcp.example.com/sse"
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold">Bearer Token / Auth Header (Optional)</label>
            <Input
              type="password"
              value={customAuth}
              onChange={(e) => setCustomAuth(e.target.value)}
              placeholder="Bearer sk_live_... (encrypted with AES-256-GCM)"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCustomModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingCustom}>
              <Globe className="h-3.5 w-3.5" />
              {savingCustom ? "Discovering tools..." : "Discover & Connect MCP"}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* MODAL 3: CONFIGURE SCOPES & AGENTS */}
      <Dialog
        open={Boolean(configTarget)}
        onClose={() => setConfigTarget(null)}
        title={configTarget ? `Configure ${configTarget.name}` : "Configure Connector"}
        description="Set Allow / Hold (Approval Required) / Deny per tool and control which agents can invoke this connector."
      >
        {configTarget && (
          <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
            {/* Scope Matrix */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Tool Scope Matrix
              </h4>
              <div className="space-y-2">
                {configTarget.discoveredTools.map((tool) => {
                  const decision = draftMatrix[tool.name] ?? "hold";
                  return (
                    <div
                      key={tool.name}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5"
                    >
                      <div className="min-w-0">
                        <code className="font-mono text-xs font-semibold">{tool.name}</code>
                        <p className="text-[11px] text-muted-foreground">{tool.description}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        {(["allow", "hold", "deny"] as ScopeDecision[]).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setDraftMatrix((prev) => ({ ...prev, [tool.name]: opt }))}
                            className={`rounded-md px-2.5 py-1 text-[10px] font-semibold uppercase transition-colors ${
                              decision === opt
                                ? opt === "allow"
                                  ? "bg-emerald-600 text-white"
                                  : opt === "hold"
                                  ? "bg-amber-500 text-white"
                                  : "bg-rose-600 text-white"
                                : "bg-muted text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Agent Permissions */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Bot className="h-3.5 w-3.5 text-primary" /> Agent Permissions
              </h4>
              <div className="space-y-2">
                {agents.map((ag) => {
                  const perm = draftAgentPerms[ag.id] ?? { enabled: false, allowedScopes: [] };
                  return (
                    <div key={ag.id} className="rounded-lg border border-border p-2.5 space-y-2">
                      <label className="flex items-center justify-between cursor-pointer text-xs">
                        <span>
                          <strong className="font-semibold">{ag.name}</strong>{" "}
                          <span className="text-muted-foreground">({ag.role})</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={perm.enabled}
                          onChange={(e) =>
                            setDraftAgentPerms((prev) => ({
                              ...prev,
                              [ag.id]: { ...perm, enabled: e.target.checked },
                            }))
                          }
                        />
                      </label>
                      {perm.enabled && (
                        <div className="flex flex-wrap gap-1.5 pl-1">
                          {configTarget.discoveredTools.map((t) => {
                            const hasScope = perm.allowedScopes.includes(t.name);
                            return (
                              <button
                                key={t.name}
                                type="button"
                                onClick={() =>
                                  setDraftAgentPerms((prev) => ({
                                    ...prev,
                                    [ag.id]: {
                                      ...perm,
                                      allowedScopes: hasScope
                                        ? perm.allowedScopes.filter((s) => s !== t.name)
                                        : [...perm.allowedScopes, t.name],
                                    },
                                  }))
                                }
                                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                                  hasScope
                                    ? "border-primary bg-primary/15 text-primary font-semibold"
                                    : "border-border text-muted-foreground"
                                }`}
                              >
                                {hasScope ? "✓ " : "+ "}
                                {t.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Rotate Credential */}
            <div className="space-y-1.5 pt-2 border-t border-border">
              <label className="text-xs font-semibold">Rotate Secret / Token (Optional)</label>
              <Input
                type="password"
                value={rotateSecret}
                onChange={(e) => setRotateSecret(e.target.value)}
                placeholder="Leave blank to keep existing encrypted credentials"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setConfigTarget(null)}>
                Cancel
              </Button>
              <Button type="button" disabled={savingConfig} onClick={() => void handleSaveConfig()}>
                {savingConfig ? "Saving..." : "Save Scopes & Permissions"}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
