"use client";

import React from "react";
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export function ToastHost() {
  const toasts = useWorkspaceStore((s) => s.toasts);
  const dismiss = useWorkspaceStore((s) => s.dismissToast);

  if (!toasts.length) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-20 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {toasts.map((t) => {
        const Icon =
          t.variant === "success"
            ? CheckCircle2
            : t.variant === "warning"
            ? AlertTriangle
            : t.variant === "destructive"
            ? XCircle
            : Info;
        const iconColor =
          t.variant === "success"
            ? "text-emerald-500"
            : t.variant === "warning"
            ? "text-amber-500"
            : t.variant === "destructive"
            ? "text-rose-500"
            : "text-primary";
        return (
          <div
            key={t.id}
            className={cn(
              "flex items-start gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-lg animate-fade-in"
            )}
          >
            <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", iconColor)} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">{t.title}</p>
              {t.description && <p className="mt-0.5 text-[11px] text-muted-foreground">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
