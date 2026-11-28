"use client";

import React, { useEffect, useState } from "react";
import { OctagonAlert, RefreshCw } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Progress } from "@/components/ui/primitives";

interface InfraData {
  topStorageWorkspaces: { id: string; name: string; plan: string; storageUsedGb: number; storageQuotaGb: number }[];
  sandboxRuns: { id: string; workspaceId: string; taskId: string; containerId: string | null; mode: string; status: string; diskUsedMb: number; startedAt: string }[];
  discordBots: { id: string; workspaceId: string; guildId: string; guildName: string; connected: boolean; lastHeartbeatAt: string | null }[];
}

export default function AdminInfrastructurePage() {
  const [data, setData] = useState<InfraData | null>(null);

  const load = async () => {
    const res = await fetch("/api/admin/infrastructure");
    if (res.ok) setData((await res.json()) as InfraData);
  };

  useEffect(() => {
    void load();
  }, []);

  const killSandbox = async (runId: string) => {
    await fetch("/api/admin/infrastructure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId }),
    });
    void load();
  };

  if (!data) return <div className="p-6 text-xs text-muted-foreground">Loading infrastructure telemetry...</div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Storage &amp; Infrastructure Monitor</h1>
          <p className="text-xs text-muted-foreground">
            Global sandbox runs, top storage-consuming workspaces, and multi-tenant Discord Bot Pool health.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Top Storage-Consuming Workspaces</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            {data.topStorageWorkspaces.map((w) => (
              <div key={w.id} className="space-y-1">
                <div className="flex justify-between">
                  <span className="font-semibold">{w.name} <Badge variant="outline" className="ml-1 text-[10px]">{w.plan}</Badge></span>
                  <span>{w.storageUsedGb} / {w.storageQuotaGb} GB</span>
                </div>
                <Progress value={(w.storageUsedGb / Math.max(1, w.storageQuotaGb)) * 100} className="h-1.5" />
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Discord Bot Pool Health</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.discordBots.map((b) => (
              <div key={b.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <div>
                  <p className="font-semibold">{b.guildName}</p>
                  <p className="font-mono text-[10px] text-muted-foreground">Guild: {b.guildId}</p>
                </div>
                <Badge variant={b.connected ? "green" : "grey"}>{b.connected ? "Online" : "Offline"}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">Recent &amp; Active Sandbox Runs</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">Run ID</th>
                <th className="px-4 py-2.5">Mode</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Disk (MB)</th>
                <th className="px-4 py-2.5 text-right">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.sandboxRuns.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 font-mono">{r.id}</td>
                  <td className="px-4 py-2.5">{r.mode}</td>
                  <td className="px-4 py-2.5">
                    <Badge variant={r.status === "completed" ? "green" : r.status === "failed" ? "red" : "blue"}>{r.status}</Badge>
                  </td>
                  <td className="px-4 py-2.5">{r.diskUsedMb} MB</td>
                  <td className="px-4 py-2.5 text-right">
                    {r.status !== "completed" && r.status !== "failed" && (
                      <Button size="sm" variant="destructive" className="h-7 text-[11px]" onClick={() => void killSandbox(r.id)}>
                        <OctagonAlert className="h-3 w-3" /> Kill Stuck Sandbox
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
