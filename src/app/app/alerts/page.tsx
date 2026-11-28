"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Activity, CheckCircle2, Search } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";
import { formatRelativeTime } from "@/lib/utils";

export default function AlertsAndFeedPage() {
  const alerts = useWorkspaceStore((s) => s.alerts);
  const activity = useWorkspaceStore((s) => s.activity);
  const resolveAlert = useWorkspaceStore((s) => s.resolveAlert);

  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (severityFilter !== "all" && a.severity !== severityFilter) return false;
      if (q && !`${a.title} ${a.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [alerts, search, severityFilter]);

  const filteredActivity = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activity.filter((act) => {
      if (typeFilter !== "all" && act.type !== typeFilter) return false;
      if (q && !`${act.actor} ${act.message}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activity, search, typeFilter]);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Alerts & Live Activity Feed</h1>
          <p className="text-xs text-muted-foreground">
            Monitor stuck agents, near-limit token warnings, CI failures, and every live office action in real time.
          </p>
        </div>
        <Badge variant={alerts.some((a) => !a.resolved) ? "red" : "green"}>{alerts.filter((a) => !a.resolved).length} open alerts</Badge>
      </div>

      {/* Shared Search & Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter alerts & events..."
              className="pl-9"
            />
          </div>
          <Select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} aria-label="Alert severity">
            <option value="all">All Alert Severities</option>
            <option value="critical">Critical</option>
            <option value="warning">Warning</option>
            <option value="info">Info</option>
          </Select>
          <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Activity type">
            <option value="all">All Activity Types</option>
            <option value="pr">Pull Requests</option>
            <option value="approval">Approvals</option>
            <option value="agent_state">Agent States</option>
            <option value="budget">Budgets</option>
            <option value="training">Training</option>
            <option value="question">Human Inbox</option>
          </Select>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Alerts Column */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500" /> System & Guardrail Alerts ({filteredAlerts.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {filteredAlerts.length === 0 && (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                {alerts.length === 0 ? "No alerts have been raised for this workspace." : "No alerts match your filters."}
              </p>
            )}
            {filteredAlerts.map((al) => (
              <div
                key={al.id}
                className={`rounded-xl border p-3.5 space-y-2 ${
                  al.resolved
                    ? "border-border opacity-60"
                    : al.severity === "critical"
                    ? "border-rose-500/40 bg-rose-500/[0.04]"
                    : al.severity === "warning"
                    ? "border-amber-500/35 bg-amber-500/[0.04]"
                    : "border-border bg-muted/30"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={al.severity === "critical" ? "red" : al.severity === "warning" ? "yellow" : "default"}>
                        {al.severity}
                      </Badge>
                      <Badge variant="outline">{al.category.replace("_", " ")}</Badge>
                      {al.resolved && <Badge variant="green">Resolved</Badge>}
                    </div>
                    <p className="text-xs font-bold">{al.title}</p>
                  </div>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{formatRelativeTime(al.createdAt)}</span>
                </div>
                <p className="text-xs text-muted-foreground">{al.description}</p>
                <div className="flex items-center justify-between pt-1">
                  {al.agentId ? (
                    <Link href={`/app/agents/${al.agentId}`} className="text-[11px] font-semibold text-primary hover:underline">
                      Open Agent Profile →
                    </Link>
                  ) : (
                    <span />
                  )}
                  {!al.resolved && (
                    <Button size="sm" variant="outline" onClick={() => void resolveAlert(al.id)} className="h-7 text-[11px]">
                      <CheckCircle2 className="h-3 w-3" /> Resolve
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Live Activity Feed Column */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" /> Audit & Activity Timeline ({filteredActivity.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {filteredActivity.length === 0 && (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                {activity.length === 0 ? "No activity recorded yet." : "No events match your filters."}
              </p>
            )}
            {filteredActivity.map((item) => (
              <div key={item.id} className="flex items-start gap-3 rounded-xl border border-border p-3 text-xs">
                <span
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                    item.severity === "danger"
                      ? "bg-rose-500"
                      : item.severity === "warn"
                      ? "bg-amber-500"
                      : item.severity === "success"
                      ? "bg-emerald-500"
                      : "bg-primary"
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <p className="leading-snug">
                    <span className="font-semibold">{item.actor}</span>{" "}
                    <span className="text-muted-foreground">{item.message}</span>
                  </p>
                  <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                    <Badge variant="secondary" className="text-[9px] px-1.5 py-0">
                      {item.type}
                    </Badge>
                    <span>{formatRelativeTime(item.timestamp)}</span>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
