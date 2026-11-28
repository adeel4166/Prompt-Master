"use client";

import React from "react";
import { cn } from "@/lib/utils";
import type { AgentStatus, ApprovalRisk, HealthStatus } from "@/lib/types";
import { Badge } from "./primitives";

export const STATUS_META: Record<
  AgentStatus,
  { label: string; dot: string; badge: "green" | "yellow" | "red" | "grey"; pulse?: boolean }
> = {
  working: { label: "Working", dot: "bg-emerald-500", badge: "green", pulse: true },
  idle: { label: "Idle", dot: "bg-amber-400", badge: "yellow" },
  stuck: { label: "Stuck", dot: "bg-rose-500", badge: "red", pulse: true },
  stopped: { label: "Stopped", dot: "bg-slate-400", badge: "grey" },
};

export function StatusDot({ status, size = "sm" }: { status: AgentStatus; size?: "sm" | "md" }) {
  const meta = STATUS_META[status];
  return (
    <span
      title={meta.label}
      aria-label={meta.label}
      className={cn(
        "inline-block rounded-full ring-2 ring-card",
        size === "sm" ? "h-2.5 w-2.5" : "h-3 w-3",
        meta.dot,
        meta.pulse && "animate-pulse-soft"
      )}
    />
  );
}

export function StatusBadge({ status }: { status: AgentStatus }) {
  const meta = STATUS_META[status];
  return (
    <Badge variant={meta.badge}>
      <span className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {meta.label}
    </Badge>
  );
}

export function HealthBadge({ health }: { health: HealthStatus }) {
  const labels = { green: "Healthy", yellow: "Attention", red: "Behind / At Risk" };
  return (
    <Badge variant={health}>
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          health === "green" ? "bg-emerald-500" : health === "yellow" ? "bg-amber-500" : "bg-rose-500"
        )}
      />
      {labels[health]}
    </Badge>
  );
}

export function RiskBadge({ risk }: { risk: ApprovalRisk }) {
  const labels = { green: "Green · Safe", yellow: "Yellow · Review", red: "Red · 2FA Required" };
  return <Badge variant={risk}>{labels[risk]}</Badge>;
}

export function AgentAvatar({
  initials,
  color,
  status,
  size = "md",
}: {
  initials: string;
  color: string;
  status?: AgentStatus;
  size?: "sm" | "md" | "lg";
}) {
  const dims = {
    sm: "h-7 w-7 text-[11px]",
    md: "h-9 w-9 text-xs",
    lg: "h-12 w-12 text-sm",
  };
  return (
    <div className="relative inline-flex shrink-0">
      <div
        className={cn(
          "flex items-center justify-center rounded-full font-semibold text-white shadow-sm",
          color,
          dims[size]
        )}
      >
        {initials}
      </div>
      {status && (
        <span className="absolute -bottom-0.5 -right-0.5">
          <StatusDot status={status} size={size === "lg" ? "md" : "sm"} />
        </span>
      )}
    </div>
  );
}
