"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, KeyRound, Loader2, LogIn, RefreshCw, ShieldCheck, X } from "lucide-react";
import { Button, Input } from "@/components/ui/primitives";

export type CliProviderId = "anthropic" | "openai" | "google";

export interface CliLinkedConnection {
  apiKeyMasked?: string | null;
  accountEmail?: string | null;
  subscriptionPlan?: string | null;
}

interface PendingView {
  loginId: string;
  state: "waiting_for_user" | "verifying" | "succeeded" | "failed";
  authUrl: string | null;
  deviceCode: string | null;
  needsCode: boolean;
  error: string | null;
  terminalOutput: string;
  expiresAt: string;
}

interface CliAuthResponse {
  ok?: boolean;
  error?: string;
  installed?: boolean;
  version?: string | null;
  installCmd?: string;
  loginCmdDisplay?: string;
  linked?: boolean;
  accountEmail?: string | null;
  subscriptionPlan?: string | null;
  terminalOutput?: string;
  pending?: PendingView | null;
  state?: string;
  connection?: CliLinkedConnection;
  discontinued?: string | null;
}

const LABELS: Record<CliProviderId, { account: string; plan: string; codeHint: string }> = {
  anthropic: {
    account: "Claude account",
    plan: "Claude Pro or Max",
    codeHint: "After you approve, Claude shows an authorization code. Copy it and paste it here.",
  },
  openai: {
    account: "ChatGPT account",
    plan: "ChatGPT Plus, Pro, Business or Enterprise",
    codeHint: "",
  },
  google: {
    account: "Google account",
    plan: "a Google account",
    codeHint: "After you approve, Google shows an authorization code. Copy it and paste it here.",
  },
};

async function callCliAuth(body: Record<string, unknown>): Promise<{ ok: boolean; data: CliAuthResponse }> {
  try {
    const res = await fetch("/api/providers/cli-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as CliAuthResponse;
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, data: { error: (err as Error).message } };
  }
}

/**
 * Per-workspace CLI subscription sign-in (Claude / Codex / Gemini).
 * The server runs the official CLI login in an isolated home for this workspace; the user approves
 * in their browser with their own subscription account.
 */
export function CliLoginPanel({
  providerId,
  providerName,
  onLinked,
}: {
  providerId: CliProviderId;
  providerName: string;
  onLinked?: (connection: CliLinkedConnection) => void;
}) {
  const label = LABELS[providerId];
  const [busy, setBusy] = useState<null | "check" | "start" | "code" | "token" | "verify">(null);
  const [discontinued, setDiscontinued] = useState<string | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [installCmd, setInstallCmd] = useState("");
  const [linked, setLinked] = useState(false);
  const [account, setAccount] = useState<{ email: string | null; plan: string | null }>({ email: null, plan: null });
  const [terminal, setTerminal] = useState("");
  const [pending, setPending] = useState<PendingView | null>(null);
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [showTokenPaste, setShowTokenPaste] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;

  const apply = useCallback((data: CliAuthResponse) => {
    if (data.discontinued !== undefined) setDiscontinued(data.discontinued ?? null);
    if (data.installed !== undefined) setInstalled(Boolean(data.installed));
    if (data.version !== undefined) setVersion(data.version ?? null);
    if (data.installCmd) setInstallCmd(data.installCmd);
    if (data.linked !== undefined) setLinked(Boolean(data.linked));
    if (data.accountEmail !== undefined || data.subscriptionPlan !== undefined) {
      setAccount({ email: data.accountEmail ?? null, plan: data.subscriptionPlan ?? null });
    }
    if (data.terminalOutput) setTerminal(data.terminalOutput);
    if (data.pending !== undefined) setPending(data.pending ?? null);
  }, []);

  const handleLinked = useCallback(
    (data: CliAuthResponse) => {
      setPending(null);
      setCode("");
      setToken("");
      setShowTokenPaste(false);
      setLinked(true);
      setSuccess(`${providerName} CLI is signed in for this workspace and passed a live test prompt.`);
      onLinkedRef.current?.(data.connection ?? {});
    },
    [providerName]
  );

  const check = useCallback(async () => {
    setBusy("check");
    setError(null);
    const { data } = await callCliAuth({ provider: providerId, action: "check" });
    apply(data);
    if (data.error) setError(data.error);
    setBusy(null);
  }, [apply, providerId]);

  useEffect(() => {
    setPending(null);
    setSuccess(null);
    setError(null);
    setCode("");
    void check();
  }, [check]);

  // Codex device-code flow: poll until the user approves in the browser.
  useEffect(() => {
    if (providerId !== "openai" || !pending || pending.state !== "waiting_for_user") return;
    let stopped = false;
    const timer = setInterval(async () => {
      const { ok, data } = await callCliAuth({ provider: providerId, action: "poll" });
      if (stopped) return;
      if (ok && data.state === "succeeded") {
        apply(data);
        handleLinked(data);
      } else if (!ok) {
        setPending(null);
        apply(data);
        setError(data.error ?? "Sign-in failed.");
      } else if (data.pending) {
        setPending(data.pending);
      }
    }, 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [apply, handleLinked, pending, providerId]);

  const start = async () => {
    setBusy("start");
    setError(null);
    setSuccess(null);
    setCode("");
    const { ok, data } = await callCliAuth({ provider: providerId, action: "start_login" });
    apply(data);
    if (!ok) setError(data.error ?? "Could not start the sign-in.");
    setBusy(null);
  };

  const cancel = async () => {
    await callCliAuth({ provider: providerId, action: "cancel" });
    setPending(null);
    setCode("");
  };

  const submitCode = async () => {
    if (!code.trim()) return;
    setBusy("code");
    setError(null);
    const { ok, data } = await callCliAuth({ provider: providerId, action: "submit_code", code: code.trim() });
    apply(data);
    if (ok) handleLinked(data);
    else {
      setPending(null);
      setError(data.error ?? "The code was not accepted.");
    }
    setBusy(null);
  };

  const saveToken = async () => {
    if (!token.trim()) return;
    setBusy("token");
    setError(null);
    const { ok, data } = await callCliAuth({ provider: providerId, action: "save_token", token: token.trim() });
    apply(data);
    if (ok) handleLinked(data);
    else setError(data.error ?? "The token was not accepted.");
    setBusy(null);
  };

  const verify = async () => {
    setBusy("verify");
    setError(null);
    setSuccess(null);
    const { ok, data } = await callCliAuth({ provider: providerId, action: "verify" });
    apply(data);
    if (ok) setSuccess("Live test prompt succeeded.");
    else setError(data.error ?? "Test failed.");
    setBusy(null);
  };

  const waiting = pending && pending.state === "waiting_for_user";

  if (discontinued) {
    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1.5">
            <p className="font-semibold">{providerName} CLI subscription sign-in is not available</p>
            <p>{discontinued}</p>
          </div>
        </div>
        <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void check()}>
          <RefreshCw className="h-3.5 w-3.5" /> Re-check
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      {/* Status terminal */}
      <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px] text-slate-200">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">Workspace CLI session · {providerName}</span>
          {busy === "check" ? (
            <span className="text-amber-400">Checking…</span>
          ) : installed ? (
            <span className="text-emerald-400">● Installed {version ? `(${version})` : ""}</span>
          ) : installed === false ? (
            <span className="text-rose-400">● Not installed on server</span>
          ) : null}
        </div>
        <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap leading-relaxed text-emerald-300">
          {terminal || "…"}
        </pre>
      </div>

      {installed === false && installCmd && (
        <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <span className="font-mono text-[11px]">{installCmd}</span>
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(installCmd)}
            className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
          >
            <Copy className="h-3 w-3" /> Copy
          </button>
        </div>
      )}

      {linked && !waiting && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Signed in{account.email ? ` as ${account.email}` : ""}
            {account.plan ? ` · ${account.plan}` : ""}. Agents using {providerName} run on this workspace&apos;s own subscription.
          </span>
        </div>
      )}

      {/* Sign-in in progress */}
      {waiting && (
        <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
          <div className="space-y-1.5">
            <p className="font-semibold">Step 1: Sign in with your {label.account}</p>
            {pending.authUrl && (
              <a
                href={pending.authUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:bg-primary/90"
              >
                Open {providerName} sign-in <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          {providerId === "openai" ? (
            <div className="space-y-1.5">
              <p className="font-semibold">Step 2: Enter this one-time code on that page</p>
              {pending.deviceCode && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-slate-950 px-3 py-2 font-mono">
                  <strong className="text-base tracking-widest text-emerald-300">{pending.deviceCode}</strong>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(pending.deviceCode ?? "")}
                    className="inline-flex items-center gap-1 font-sans font-semibold text-primary hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
              )}
              <p className="flex items-center gap-1.5 text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for you to approve in the browser. This page updates by itself.
              </p>
              <p className="text-[11px] text-muted-foreground">
                If ChatGPT says device code login is off, turn on “Device code authorization for Codex” in ChatGPT → Settings → Security, then sign in again.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <p className="font-semibold">Step 2: Paste the authorization code</p>
              <p className="text-muted-foreground">{label.codeHint}</p>
              <div className="flex items-center gap-2">
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Paste authorization code"
                  className="flex-1 font-mono text-xs"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button type="button" size="sm" disabled={busy !== null || !code.trim()} onClick={() => void submitCode()}>
                  {busy === "code" ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Verifying…
                    </>
                  ) : (
                    "Submit code"
                  )}
                </Button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => void cancel()}
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" /> Cancel sign-in
          </button>
        </div>
      )}

      {error && <p className="font-medium text-destructive">{error}</p>}
      {success && <p className="font-medium text-emerald-600 dark:text-emerald-400">{success}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {!waiting && (
          <Button type="button" size="sm" disabled={busy !== null || installed === false} onClick={() => void start()}>
            {busy === "start" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
            {linked ? "Sign in with a different account" : `Sign in with ${label.account}`}
          </Button>
        )}
        {linked && !waiting && (
          <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void verify()}>
            {busy === "verify" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            Test connection
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => void check()}>
          <RefreshCw className="h-3.5 w-3.5" /> Re-check
        </Button>
      </div>

      {providerId === "anthropic" && !waiting && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <button
            type="button"
            onClick={() => setShowTokenPaste((v) => !v)}
            className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
          >
            <KeyRound className="h-3.5 w-3.5" /> Already ran <code className="font-mono">claude setup-token</code> on your computer? Paste the token
          </button>
          {showTokenPaste && (
            <div className="space-y-2">
              <p className="text-muted-foreground">
                On a computer with Claude Code, run <code className="rounded bg-muted px-1 font-mono">claude setup-token</code>, sign in, and paste the token it prints (it starts with <code className="font-mono">sk-ant-oat01-</code>).
              </p>
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="sk-ant-oat01-…"
                  className="flex-1 font-mono text-xs"
                  autoComplete="off"
                />
                <Button type="button" size="sm" disabled={busy !== null || !token.trim()} onClick={() => void saveToken()}>
                  {busy === "token" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Verify &amp; save
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
        Requires {label.plan}. The session belongs to this workspace only: it is stored encrypted (AES-256-GCM) in an isolated CLI home on the server and is never shared with other workspaces or the server&apos;s own login.
      </p>
    </div>
  );
}
