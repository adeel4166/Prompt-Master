"use client";

import React, { useEffect, useState } from "react";
import { OctagonAlert, Megaphone } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Switch } from "@/components/ui/primitives";

interface SystemData {
  settings: {
    globalKillSwitch: boolean;
    cliOauthEnabled: boolean;
    signupsEnabled: boolean;
    maintenanceMode: boolean;
    announcementBanner: string | null;
  };
  auditLogs: { id: string; actorEmail: string; action: string; targetType: string; targetId: string; createdAt: string }[];
}

export default function AdminSystemPage() {
  const [data, setData] = useState<SystemData | null>(null);
  const [bannerDraft, setBannerDraft] = useState("");

  const load = async () => {
    const res = await fetch("/api/admin/system");
    if (res.ok) {
      const json = (await res.json()) as SystemData;
      setData(json);
      setBannerDraft(json.settings.announcementBanner ?? "");
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const patch = async (body: Record<string, unknown>) => {
    await fetch("/api/admin/system", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    void load();
  };

  if (!data) return <div className="p-6 text-xs text-muted-foreground">Loading system controls...</div>;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Global Feature Flags, Announcements &amp; Security</h1>
        <p className="text-xs text-muted-foreground">
          Platform-wide kill switch, feature toggles, broadcast banner, and immutable Super Admin audit trail.
        </p>
      </div>

      {/* Global Kill Switch */}
      <Card className={data.settings.globalKillSwitch ? "border-rose-500 bg-rose-500/[0.05]" : ""}>
        <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-bold flex items-center gap-2">
              <OctagonAlert className="h-4 w-4 text-rose-500" /> Platform-Wide Global Kill Switch
            </p>
            <p className="text-xs text-muted-foreground">
              Immediately halts all new sandbox executions across every tenant during maintenance or security incidents.
            </p>
          </div>
          <Button
            variant={data.settings.globalKillSwitch ? "success" : "destructive"}
            onClick={() => void patch({ globalKillSwitch: !data.settings.globalKillSwitch })}
          >
            {data.settings.globalKillSwitch ? "Deactivate Global Kill Switch" : "Activate Global Kill Switch"}
          </Button>
        </CardContent>
      </Card>

      {/* Feature Flags & Broadcast Banner */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-sm">Feature Toggles</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span>Allow New User Signups</span>
              <Switch ariaLabel="Allow new user signups" checked={data.settings.signupsEnabled} onCheckedChange={(v) => void patch({ signupsEnabled: v })} />
            </div>
            <div className="flex items-center justify-between">
              <span>Enable CLI OAuth Subscription Login Globally</span>
              <Switch ariaLabel="Enable CLI OAuth globally" checked={data.settings.cliOauthEnabled} onCheckedChange={(v) => void patch({ cliOauthEnabled: v })} />
            </div>
            <div className="flex items-center justify-between">
              <span>Maintenance Mode Banner</span>
              <Switch ariaLabel="Toggle maintenance mode" checked={data.settings.maintenanceMode} onCheckedChange={(v) => void patch({ maintenanceMode: v })} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><Megaphone className="h-4 w-4 text-primary" /> Broadcast Announcement</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs">
            <Input
              value={bannerDraft}
              onChange={(e) => setBannerDraft(e.target.value)}
              placeholder="e.g. Scheduled maintenance Sunday 02:00 UTC..."
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => void patch({ announcementBanner: null })}>Clear Banner</Button>
              <Button size="sm" onClick={() => void patch({ announcementBanner: bannerDraft.trim() || null })}>Publish Banner</Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Platform Audit Log */}
      <Card>
        <CardHeader><CardTitle className="text-sm">Immutable Platform Audit Log</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-xs">
          {data.auditLogs.length === 0 ? (
            <p className="text-muted-foreground">No Super Admin actions recorded yet.</p>
          ) : (
            data.auditLogs.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
                <div>
                  <Badge variant="outline" className="font-mono text-[10px] mr-2">{log.action}</Badge>
                  <span className="font-medium">{log.targetType}:{log.targetId}</span>
                  <span className="ml-2 text-muted-foreground">by {log.actorEmail}</span>
                </div>
                <span className="text-[11px] text-muted-foreground">{new Date(log.createdAt).toLocaleString()}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
