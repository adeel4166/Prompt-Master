"use client";

import React, { useEffect, useState } from "react";
import { RefreshCw, Unlink } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@/components/ui/primitives";

interface IntegrationsData {
  githubOauthConfigured: boolean;
  githubInstallations: { id: string; workspaceName: string; org: string; status: string }[];
  discordBots: { id: string; workspaceName: string; guildId: string; guildName: string; connected: boolean; lastHeartbeatAt: string | null }[];
  mcpSummary: { type: string; connected: number; total: number }[];
}

export default function AdminIntegrationsPage() {
  const [data, setData] = useState<IntegrationsData | null>(null);

  const load = async () => {
    const res = await fetch("/api/admin/integrations");
    if (res.ok) setData((await res.json()) as IntegrationsData);
  };

  useEffect(() => {
    void load();
  }, []);

  const disconnect = async (type: "disconnect_discord" | "disconnect_github", id: string) => {
    await fetch("/api/admin/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, id }),
    });
    void load();
  };

  if (!data) return <div className="p-6 text-xs text-muted-foreground">Loading integrations telemetry...</div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Platform Integrations &amp; Bot Pool Control</h1>
          <p className="text-xs text-muted-foreground">
            Monitor platform GitHub OAuth, connected tenant repos, multi-tenant Discord Bot Pool, and MCP connector adoption.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">GitHub OAuth &amp; Tenant Installations</CardTitle>
            <Badge variant={data.githubOauthConfigured ? "green" : "yellow"}>
              {data.githubOauthConfigured ? "Live OAuth Configured" : "Dev Fallback Mode"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.githubInstallations.map((g) => (
              <div key={g.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <div>
                  <p className="font-semibold">{g.workspaceName}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">org: {g.org}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={g.status === "active" ? "green" : "grey"}>{g.status}</Badge>
                  {g.status === "active" && (
                    <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-600" onClick={() => void disconnect("disconnect_github", g.id)}>
                      <Unlink className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Multi-Tenant Discord Bot Pool</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.discordBots.map((b) => (
              <div key={b.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <div>
                  <p className="font-semibold">{b.workspaceName} — {b.guildName}</p>
                  <p className="font-mono text-[10px] text-muted-foreground">Guild: {b.guildId}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={b.connected ? "green" : "grey"}>{b.connected ? "Online" : "Offline"}</Badge>
                  {b.connected && (
                    <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-600" onClick={() => void disconnect("disconnect_discord", b.id)}>
                      <Unlink className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">MCP Connector Adoption Across Platform</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
          {data.mcpSummary.map((m) => (
            <div key={m.type} className="rounded-xl border border-border p-3">
              <p className="font-semibold capitalize">{m.type}</p>
              <p className="mt-1 text-lg font-bold">{m.connected} <span className="text-xs font-normal text-muted-foreground">/ {m.total} active</span></p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
