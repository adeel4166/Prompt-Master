"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Check, ChevronDown, Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import { apiRequest } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export interface PickerModel {
  id: string;
  displayName: string;
  provider: "claude" | "gemini" | "codex";
  authMode: "cli_oauth" | "api_key";
  contextWindow: number | null;
  tier: "flagship" | "balanced" | "fast";
  source: "live_api" | "cli_subscription";
  description?: string;
}

export interface PickerGroup {
  provider: "claude" | "gemini" | "codex";
  label: string;
  connected: boolean;
  authMode: "cli_oauth" | "api_key" | null;
  modelsSyncedAt: string | null;
  models: PickerModel[];
}

export interface ModelCatalog {
  groups: PickerGroup[];
  anyConnected: boolean;
  emptyState: { message: string; href: string } | null;
}

const CONNECT_HREF = "/app/settings?tab=security";

/* Shared catalog cache so every picker on the page uses one request. */
let cache: { at: number; data: ModelCatalog } | null = null;
let inflight: Promise<ModelCatalog | null> | null = null;
const listeners = new Set<(c: ModelCatalog) => void>();

async function loadCatalog(force = false): Promise<ModelCatalog | null> {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.data;
  if (!force && inflight) return inflight;
  inflight = (async () => {
    const res = force
      ? await apiRequest<ModelCatalog & { results?: { ok: boolean; error?: string }[] }>("/api/ai-providers/sync-models", { method: "POST", body: { provider: "all" } })
      : await apiRequest<ModelCatalog>("/api/ai-providers/models");
    if (!res.ok || !res.data) {
      if (force) throw new Error(res.error ?? "Could not refresh models.");
      return null;
    }
    cache = { at: Date.now(), data: res.data };
    listeners.forEach((l) => l(res.data!));
    const failed = (res.data as { results?: { ok: boolean; error?: string }[] }).results?.filter((r) => !r.ok) ?? [];
    if (force && failed.length) throw new Error(failed.map((f) => f.error).join(" · "));
    return res.data;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export function useModelCatalog() {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(cache?.data ?? null);
  const [loading, setLoading] = useState(!cache);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const l = (c: ModelCatalog) => setCatalog(c);
    listeners.add(l);
    void loadCatalog()
      .then((c) => c && setCatalog(c))
      .finally(() => setLoading(false));
    return () => {
      listeners.delete(l);
    };
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const c = await loadCatalog(true);
      if (c) setCatalog(c);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  const findModel = useCallback(
    (id: string | null | undefined) => {
      if (!id || !catalog) return null;
      for (const g of catalog.groups) {
        const m = g.models.find((x) => x.id === id);
        if (m) return m;
      }
      return null;
    },
    [catalog]
  );

  return { catalog, loading, refreshing, error, refresh, findModel };
}

const PROVIDER_DOT: Record<PickerModel["provider"], string> = {
  claude: "bg-orange-500",
  gemini: "bg-sky-500",
  codex: "bg-emerald-500",
};

const TIER_STYLE: Record<PickerModel["tier"], string> = {
  flagship: "bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/25",
  balanced: "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25",
  fast: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
};

const TIER_LABEL: Record<PickerModel["tier"], string> = { flagship: "Flagship", balanced: "Balanced", fast: "Fast" };

function formatContext(n: number | null): string | null {
  if (!n) return null;
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M ctx` : `${Math.round(n / 1000)}K ctx`;
}

export function ModelTag({ authMode }: { authMode: "cli_oauth" | "api_key" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wide",
        authMode === "cli_oauth"
          ? "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
          : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
      )}
    >
      {authMode === "cli_oauth" ? "CLI" : "API"}
    </span>
  );
}

/**
 * Provider-grouped model picker fed by the workspace's live model catalog (GET /api/ai-providers/models).
 * Shows only models the connected providers really expose, with search, tier badges and a live "Refresh Models".
 */
export function ModelPicker({
  value,
  onChange,
  placeholder = "Select a model",
  allowClear = false,
  clearLabel = "Automatic (best available)",
  disabled = false,
  className,
  id,
}: {
  value: string | null;
  onChange: (modelId: string | null, model: PickerModel | null) => void;
  placeholder?: string;
  allowClear?: boolean;
  clearLabel?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  const { catalog, loading, refreshing, error, refresh, findModel } = useModelCatalog();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rect, setRect] = useState<{ left: number; top: number; width: number; maxHeight: number; above: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = findModel(value);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const width = Math.min(Math.max(r.width, 340), vw - 16);
    const left = Math.min(Math.max(8, r.left), vw - width - 8);
    const below = vh - r.bottom - 12;
    const above = r.top - 12;
    const useAbove = below < 320 && above > below;
    setRect({ left, top: useAbove ? r.top - 6 : r.bottom + 6, width, maxHeight: Math.min(440, Math.max(220, useAbove ? above : below)), above: useAbove });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const on = () => place();
    window.addEventListener("resize", on);
    window.addEventListener("scroll", on, true);
    return () => {
      window.removeEventListener("resize", on);
      window.removeEventListener("scroll", on, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    setTimeout(() => searchRef.current?.focus(), 0);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (catalog?.groups ?? []).map((g) => ({
      ...g,
      models: q ? g.models.filter((m) => `${m.displayName} ${m.id} ${m.tier}`.toLowerCase().includes(q)) : g.models,
    }));
  }, [catalog, query]);

  const pick = (m: PickerModel | null) => {
    onChange(m?.id ?? null, m);
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex min-h-10 w-full items-center gap-2.5 rounded-lg border border-input bg-background px-3 py-2 text-left text-sm shadow-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          open && "border-primary/50 ring-2 ring-primary/15",
          className
        )}
      >
        {selected ? (
          <>
            <span className={cn("h-2 w-2 shrink-0 rounded-full", PROVIDER_DOT[selected.provider])} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium leading-tight">{selected.displayName}</span>
              <span className="block truncate font-mono text-[11px] leading-tight text-muted-foreground">{selected.id}</span>
            </span>
            <span className={cn("hidden rounded-full border px-1.5 py-px text-[10px] font-medium sm:inline", TIER_STYLE[selected.tier])}>
              {TIER_LABEL[selected.tier]}
            </span>
            <ModelTag authMode={selected.authMode} />
          </>
        ) : value ? (
          <span className="min-w-0 flex-1">
            <span className="block truncate font-mono text-[13px]">{value}</span>
            <span className="block truncate text-[11px] text-amber-600 dark:text-amber-400">
              {loading ? "Checking availability…" : "Not offered by your connected providers — pick a live model"}
            </span>
          </span>
        ) : (
          <span className="flex-1 truncate text-muted-foreground">{allowClear ? clearLabel : placeholder}</span>
        )}
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            style={{
              position: "fixed",
              left: rect.left,
              width: rect.width,
              ...(rect.above ? { bottom: window.innerHeight - rect.top } : { top: rect.top }),
              maxHeight: rect.maxHeight,
            }}
            className="z-[70] flex flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl animate-fade-in"
          >
            <div className="flex items-center gap-2 border-b border-border p-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search models…"
                  className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-7 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                {query && (
                  <button type="button" onClick={() => setQuery("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground" aria-label="Clear search">
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={refreshing}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-[11px] font-medium hover:bg-accent disabled:opacity-60"
                title="Re-query each connected provider for its current models"
              >
                {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Refresh Models
              </button>
            </div>

            {error && <p className="border-b border-border bg-rose-500/5 px-3 py-2 text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}

            <div className="flex-1 overflow-y-auto overscroll-contain py-1">
              {allowClear && (
                <button
                  type="button"
                  onClick={() => pick(null)}
                  className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent", !value && "bg-primary/5")}
                >
                  <span className="flex-1 font-medium">{clearLabel}</span>
                  {!value && <Check className="h-3.5 w-3.5 text-primary" />}
                </button>
              )}

              {loading && !catalog && (
                <div className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading live models…
                </div>
              )}

              {catalog && !catalog.anyConnected && (
                <div className="px-4 py-6 text-center">
                  <p className="text-xs text-muted-foreground">{catalog.emptyState?.message ?? "No AI provider connected yet."}</p>
                  <Link href={catalog.emptyState?.href ?? CONNECT_HREF} className="mt-3 inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90">
                    <Plus className="h-3.5 w-3.5" /> Connect Provider
                  </Link>
                </div>
              )}

              {catalog?.anyConnected &&
                groups.map((g) => (
                  <div key={g.provider} className="py-1">
                    <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-popover/95 px-3 py-1.5 backdrop-blur">
                      <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        <span className={cn("h-1.5 w-1.5 rounded-full", PROVIDER_DOT[g.provider])} />
                        {g.label}
                      </span>
                      {g.connected ? (
                        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                          ● Connected · {g.authMode === "cli_oauth" ? "CLI" : "API Key"}
                        </span>
                      ) : (
                        <Link href={CONNECT_HREF} className="inline-flex items-center gap-0.5 text-[10px] font-medium text-primary hover:underline">
                          Connect Provider <Plus className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                    {g.connected && g.models.length === 0 && (
                      <p className="px-3 py-2 text-[11px] text-muted-foreground">
                        {query ? "No models match your search." : "No models synced yet — click Refresh Models."}
                      </p>
                    )}
                    {g.models.map((m) => {
                      const active = m.id === value;
                      const ctx = formatContext(m.contextWindow);
                      return (
                        <button
                          key={`${g.provider}-${m.id}`}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => pick(m)}
                          className={cn(
                            "flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-accent",
                            active && "bg-primary/[0.06]"
                          )}
                          title={m.description}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-medium leading-tight">{m.displayName}</span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-tight text-muted-foreground">
                              <span className="truncate font-mono">{m.id}</span>
                              {ctx && <span className="shrink-0">· {ctx}</span>}
                            </span>
                          </span>
                          <span className={cn("shrink-0 rounded-full border px-1.5 py-px text-[10px] font-medium", TIER_STYLE[m.tier])}>
                            {TIER_LABEL[m.tier]}
                          </span>
                          <ModelTag authMode={m.authMode} />
                          <Check className={cn("h-3.5 w-3.5 shrink-0 text-primary", active ? "opacity-100" : "opacity-0")} />
                        </button>
                      );
                    })}
                  </div>
                ))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
