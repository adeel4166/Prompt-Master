"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Cpu,
  KeyRound,
  Terminal,
  RefreshCw,
  LogOut,
  LogIn,
  ShieldCheck,
  Gauge,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Progress } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { CliLoginPanel } from "@/components/providers/cli-login-panel";
import { formatCurrency, formatTokens } from "@/lib/utils";

type LlmProvider = "anthropic" | "openai" | "google";

interface ProviderStatItem {
  providerId: LlmProvider;
  name: string;
  cliCommand: string;
  installCmd: string;
  connected: boolean;
  status: "connected" | "expiring_soon" | "disconnected";
  authMethod: "api_key" | "cli_oauth";
  maskedPreview: string | null;
  accountEmail: string | null;
  subscriptionPlan: string | null;
  expiresAt: string | null;
  updatedAt: string | null;
  cliInstalled: boolean;
  cliAuthenticated: boolean;
  stats: {
    todayTokens: number;
    dailyTokenLimit: number | null;
    remainingTodayTokens: number | null;
    monthTokens: number;
    todayCostUsd: number;
    monthCostUsd: number;
    requestsLastHour: number;
    requestsToday: number;
  };
  rateLimits: {
    liveProbed: boolean;
    liveError?: string | null;
    rpmLimit: string | null;
    rpmRemaining: string | null;
    tpmLimit: string | null;
    tpmRemaining: string | null;
    resetAt: string | null;
  };
}

export function ProviderSubscriptionsPanel() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [providers, setProviders] = useState<ProviderStatItem[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggingOutId, setLoggingOutId] = useState<LlmProvider | null>(null);

  // Login / Switch Modal state
  const [modalProvider, setModalProvider] = useState<ProviderStatItem | null>(null);
  const [modalMode, setModalMode] = useState<"api_key" | "cli_oauth">("api_key");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [savingAuth, setSavingAuth] = useState(false);
  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/providers/stats");
      if (res.ok) {
        const data = (await res.json()) as { fetchedAt: string; providers: ProviderStatItem[] };
        setProviders(data.providers);
        setFetchedAt(data.fetchedAt);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleLogout = async (providerId: LlmProvider, name: string) => {
    setLoggingOutId(providerId);
    try {
      const res = await fetch(`/api/providers?provider=${providerId}`, { method: "DELETE" });
      if (res.ok) {
        pushToast({
          title: `${name} Logged Out`,
          description: "Encrypted credentials removed from workspace vault.",
          variant: "default",
        });
        await loadStats();
      }
    } finally {
      setLoggingOutId(null);
    }
  };

  const openAuthModal = (p: ProviderStatItem) => {
    setModalProvider(p);
    setModalMode(p.authMethod);
    setApiKeyDraft("");
  };

  const handleSaveApiKey = async () => {
    if (!modalProvider || !apiKeyDraft.trim()) return;
    setSavingAuth(true);
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: modalProvider.providerId,
          authMethod: "api_key",
          rawApiKey: apiKeyDraft.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save key");
      pushToast({
        title: `${modalProvider.name} Connected`,
        description: "API key encrypted in MySQL vault & rate limits synced.",
        variant: "success",
      });
      setModalProvider(null);
      await loadStats();
    } catch (err) {
      pushToast({ title: "Error", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingAuth(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Cpu className="h-4 w-4 text-primary" /> AI Subscriptions, Live Token Quotas &amp; Rate Limits
          </CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Manage Claude, ChatGPT/Codex, and Gemini logins/logouts with real-time per-provider token usage, remaining caps, and live rate limits.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {fetchedAt && (
            <span className="text-[10px] font-mono text-muted-foreground">
              Live · {new Date(fetchedAt).toLocaleTimeString()}
            </span>
          )}
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void loadStats()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh Stats
          </Button>
        </div>
      </CardHeader>

      <CardContent className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {providers.map((p) => {
          const limit = p.stats.dailyTokenLimit;
          const usedPct = limit ? Math.min(100, Math.round((p.stats.todayTokens / Math.max(1, limit)) * 100)) : null;
          return (
            <div key={p.providerId} className="flex flex-col justify-between rounded-xl border border-border bg-card p-4 space-y-4">
              <div className="space-y-3">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">{p.name}</h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {p.connected
                        ? p.authMethod === "cli_oauth"
                          ? `CLI · ${p.accountEmail || p.maskedPreview || "Authenticated"}`
                          : `BYOK · ${p.maskedPreview || "Encrypted"}`
                        : "Not signed in"}
                    </p>
                  </div>
                  <Badge variant={p.connected ? "green" : "grey"} className="text-[10px]">
                    {p.connected ? (p.authMethod === "cli_oauth" ? "CLI Active" : "API Active") : "Logged Out"}
                  </Badge>
                </div>

                {/* Live Token Usage & Remaining Meter */}
                <div className="rounded-lg bg-muted/40 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Today&apos;s Tokens</span>
                    <span className="font-mono font-bold">
                      {formatTokens(p.stats.todayTokens)}
                      {limit ? ` / ${formatTokens(limit)}` : ""}
                    </span>
                  </div>
                  {usedPct !== null && <Progress value={usedPct} className="h-1.5" />}
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-muted-foreground">
                      {p.stats.remainingTodayTokens !== null
                        ? `${formatTokens(p.stats.remainingTodayTokens)} remaining`
                        : `${p.stats.requestsToday} requests today`}
                    </span>
                    <span className="text-muted-foreground">
                      30d: {formatTokens(p.stats.monthTokens)}
                    </span>
                  </div>
                </div>

                {/* Live Rate Limits & Spend */}
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg border border-border p-2">
                    <span className="text-muted-foreground flex items-center gap-1">
                      <Gauge className="h-3 w-3 text-primary" /> Rate Limit
                    </span>
                    <p className="font-mono font-semibold mt-0.5">
                      {p.rateLimits.rpmRemaining && p.rateLimits.rpmLimit
                        ? `${p.rateLimits.rpmRemaining} / ${p.rateLimits.rpmLimit}`
                        : "—"}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {p.rateLimits.liveProbed ? "Live API headers" : `${p.stats.requestsLastHour} req/hr`}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border p-2">
                    <span className="text-muted-foreground flex items-center gap-1">
                      <ShieldCheck className="h-3 w-3 text-emerald-500" /> Direct Spend
                    </span>
                    <p className="font-mono font-semibold mt-0.5">
                      {p.authMethod === "cli_oauth" ? "$0.00" : formatCurrency(p.stats.monthCostUsd)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {p.authMethod === "cli_oauth" ? "Covered by CLI plan" : `Today: ${formatCurrency(p.stats.todayCostUsd)}`}
                    </p>
                  </div>
                </div>
              </div>

              {/* Login / Switch / Logout Actions */}
              <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
                <Button size="sm" variant={p.connected ? "outline" : "default"} onClick={() => openAuthModal(p)}>
                  <LogIn className="h-3.5 w-3.5" />
                  {p.connected ? "Switch / Change" : "Login / Connect"}
                </Button>
                {p.connected && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={loggingOutId === p.providerId}
                    onClick={() => void handleLogout(p.providerId, p.name)}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {loggingOutId === p.providerId ? "..." : "Logout"}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </CardContent>

      {/* LOGIN / SWITCH AUTH MODAL */}
      <Dialog
        open={Boolean(modalProvider)}
        onClose={() => setModalProvider(null)}
        title={modalProvider ? `Configure ${modalProvider.name}` : "Configure Provider"}
        description="Use a direct API key (BYOK) or sign the official CLI in with your own subscription."
      >
        {modalProvider && (
          <div className="space-y-4 text-xs">
            <div className="flex gap-2 rounded-lg bg-muted/50 p-1">
              <button
                type="button"
                onClick={() => setModalMode("api_key")}
                className={`flex-1 rounded-md py-1.5 font-semibold inline-flex items-center justify-center gap-1.5 ${
                  modalMode === "api_key" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground"
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" /> API Key (BYOK)
              </button>
              <button
                type="button"
                onClick={() => setModalMode("cli_oauth")}
                className={`flex-1 rounded-md py-1.5 font-semibold inline-flex items-center justify-center gap-1.5 ${
                  modalMode === "cli_oauth" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground"
                }`}
              >
                <Terminal className="h-3.5 w-3.5" /> CLI Login (Subscription)
              </button>
            </div>

            {modalMode === "api_key" ? (
              <div className="space-y-3">
                <Input
                  type="password"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={`Paste your ${modalProvider.name} API key...`}
                  className="font-mono"
                />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setModalProvider(null)}>Cancel</Button>
                  <Button disabled={savingAuth || !apiKeyDraft.trim()} onClick={() => void handleSaveApiKey()}>
                    {savingAuth ? "Validating..." : "Save & Verify Key"}
                  </Button>
                </div>
              </div>
            ) : (
              <CliLoginPanel
                key={modalProvider.providerId}
                providerId={modalProvider.providerId}
                providerName={modalProvider.name}
                onLinked={() => {
                  pushToast({
                    title: `${modalProvider.name} CLI signed in`,
                    description: "Verified with a live prompt and saved for this workspace.",
                    variant: "success",
                  });
                  void loadStats();
                }}
              />
            )}
          </div>
        )}
      </Dialog>
    </Card>
  );
}
