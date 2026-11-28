"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  GitBranch,
  KeyRound,
  Rocket,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Eye,
  EyeOff,
  Terminal,
  ShieldCheck,
  ExternalLink,
  Plus,
  Trash2,
  Copy,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";
import { ONBOARDING_TEMPLATES } from "@/lib/blueprints";
import { Badge, Button, Card, CardContent, Input, Progress } from "@/components/ui/primitives";

type TemplateKey = "Web Agency" | "App Studio" | "Startup";
type LLMProviderId = "anthropic" | "openai" | "google";

interface RealProviderState {
  providerId: LLMProviderId;
  name: string;
  authMethod: "api_key" | "cli_oauth";
  cliCommand: string;
  defaultPlan: string;
  keyPlaceholder: string;
  portalUrl: string;
  apiKey: string;
  apiKeyMasked: string;
  accountEmail: string;
  subscriptionPlan: string;
  connected: boolean;
  saving: boolean;
}

export default function OnboardingWizardPage() {
  const router = useRouter();
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [companyName, setCompanyName] = useState("");
  const [githubOrg, setGithubOrg] = useState("");
  const [githubPat, setGithubPat] = useState("");
  const [githubConnected, setGithubConnected] = useState(false);
  const [githubRepoCount, setGithubRepoCount] = useState(0);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [savingGithub, setSavingGithub] = useState(false);

  const [template, setTemplate] = useState<TemplateKey>("Startup");
  const [setupMode, setSetupMode] = useState<"template" | "custom" | "blank">("blank");
  const [customDepts, setCustomDepts] = useState<
    {
      name: string;
      purpose: string;
      agents: {
        name: string;
        role: string;
        purpose: string;
        job: string;
        model: string;
        credentialSource: "auto" | "api_key" | "cli_session";
      }[];
    }[]
  >([]);
  const [launching, setLaunching] = useState(false);
  const [activeProviderTab, setActiveProviderTab] = useState<LLMProviderId>("anthropic");
  const [cliProbe, setCliProbe] = useState<{
    checking: boolean;
    installed: boolean | null;
    version: string | null;
    authenticated: boolean;
    installCmd: string;
    loginCmdDisplay: string;
    terminalOutput: string;
    authUrl: string | null;
    deviceCode: string | null;
    error: string | null;
  }>({
    checking: false,
    installed: null,
    version: null,
    authenticated: false,
    installCmd: "",
    loginCmdDisplay: "",
    terminalOutput: "",
    authUrl: null,
    deviceCode: null,
    error: null,
  });
  const [showKeys, setShowKeys] = useState<Record<LLMProviderId, boolean>>({
    anthropic: false,
    openai: false,
    google: false,
  });

  // All providers start UNCONNECTED with empty inputs — 100% real-time, supports both BYOK API Key & CLI Login
  const [providers, setProviders] = useState<Record<LLMProviderId, RealProviderState>>({
    anthropic: {
      providerId: "anthropic",
      name: "Anthropic Claude",
      authMethod: "api_key",
      cliCommand: "claude login",
      defaultPlan: "Claude Pro / Max",
      keyPlaceholder: "sk-ant-api03-...",
      portalUrl: "https://console.anthropic.com/settings/keys",
      apiKey: "",
      apiKeyMasked: "",
      accountEmail: "",
      subscriptionPlan: "Claude Pro / Max",
      connected: false,
      saving: false,
    },
    openai: {
      providerId: "openai",
      name: "OpenAI Codex",
      authMethod: "api_key",
      cliCommand: "codex login --device-auth",
      defaultPlan: "ChatGPT Plus / Pro",
      keyPlaceholder: "sk-proj-...",
      portalUrl: "https://platform.openai.com/api-keys",
      apiKey: "",
      apiKeyMasked: "",
      accountEmail: "",
      subscriptionPlan: "ChatGPT Plus / Pro",
      connected: false,
      saving: false,
    },
    google: {
      providerId: "google",
      name: "Google Gemini",
      authMethod: "api_key",
      cliCommand: "gemini",
      defaultPlan: "Gemini Code Assist / Pro CLI",
      keyPlaceholder: "AIzaSy...",
      portalUrl: "https://aistudio.google.com/apikey",
      apiKey: "",
      apiKeyMasked: "",
      accountEmail: "",
      subscriptionPlan: "Gemini Code Assist / Pro CLI",
      connected: false,
      saving: false,
    },
  });

  // Read ?step=3&github=connected after GitHub OAuth redirect, and load real workspace from MySQL
  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const stepParam = sp.get("step");
      if (stepParam === "2" || stepParam === "3" || stepParam === "4") {
        setStep(Number(stepParam) as 2 | 3 | 4);
      }
      if (sp.get("github") === "connected") {
        setGithubConnected(true);
        setStatusBanner("GitHub successfully connected via OAuth! Your repositories are synced and encrypted.");
        pushToast({
          title: "GitHub Connected via OAuth",
          description: "Your GitHub account and repositories are now linked to your workspace.",
          variant: "success",
        });
      }
    }

    void fetch("/api/workspace")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        if (data.workspace?.name) setCompanyName(data.workspace.name);
        if (data.githubInstallation?.status === "active") {
          setGithubConnected(true);
          if (data.githubInstallation.org) setGithubOrg(data.githubInstallation.org);
          if (Array.isArray(data.githubInstallation.connectedRepos)) {
            setGithubRepoCount(data.githubInstallation.connectedRepos.length);
          }
        } else if (data.workspace?.githubOrg) {
          setGithubOrg(data.workspace.githubOrg);
        }
        if (Array.isArray(data.providers)) {
          setProviders((prev) => {
            const next = { ...prev };
            for (const p of data.providers as {
              providerId: string;
              status: string;
              apiKeyMasked?: string;
            }[]) {
              if (p.providerId === "anthropic" || p.providerId === "openai" || p.providerId === "google") {
                next[p.providerId] = {
                  ...next[p.providerId],
                  connected: p.status === "connected",
                  apiKeyMasked: p.apiKeyMasked || "",
                };
              }
            }
            return next;
          });
        }
      })
      .catch(() => {});
  }, [pushToast]);

  const handleSaveGitHubPat = async () => {
    if (!githubOrg.trim()) {
      pushToast({ title: "Enter your GitHub username or org", variant: "warning" });
      return;
    }
    setSavingGithub(true);
    try {
      const res = await fetch("/api/github/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          org: githubOrg.trim(),
          accessToken: githubPat.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "GitHub connection failed");
      setGithubConnected(true);
      setGithubPat("");
      setStatusBanner(`GitHub successfully connected (@${githubOrg.trim()})!`);
      pushToast({
        title: "GitHub Connected",
        description: `Linked organization ${githubOrg.trim()} in MySQL.`,
        variant: "success",
      });
    } catch (err) {
      pushToast({ title: "GitHub Error", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSavingGithub(false);
    }
  };

  const handleValidateAndSaveProvider = async (providerId: LLMProviderId) => {
    const p = providers[providerId];
    if (!p.apiKey.trim()) {
      pushToast({ title: "Enter an API key first", variant: "warning" });
      return;
    }
    setProviders((prev) => ({
      ...prev,
      [providerId]: { ...prev[providerId], saving: true },
    }));
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: providerId,
          authMethod: "api_key",
          rawApiKey: p.apiKey.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save provider key");
      setProviders((prev) => ({
        ...prev,
        [providerId]: {
          ...prev[providerId],
          apiKey: "",
          apiKeyMasked: data.connection?.apiKeyMasked || "Encrypted in Vault",
          connected: true,
          saving: false,
        },
      }));
      setStatusBanner(`${p.name} API key successfully validated & encrypted in your workspace vault!`);
      pushToast({
        title: `${p.name} Connected`,
        description:
          data.pingStatus === "verified"
            ? "Live API ping verified & encrypted with AES-256-GCM."
            : "Key format validated & encrypted with AES-256-GCM.",
        variant: "success",
      });
    } catch (err) {
      setProviders((prev) => ({
        ...prev,
        [providerId]: { ...prev[providerId], saving: false },
      }));
      pushToast({ title: "Provider Error", description: (err as Error).message, variant: "destructive" });
    }
  };

  const runCliAction = async (providerId: LLMProviderId, action: "check" | "start_login" | "verify") => {
    setCliProbe((prev) => ({ ...prev, checking: true, error: null }));
    try {
      const res = await fetch("/api/providers/cli-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, action }),
      });
      const data = await res.json();
      setCliProbe({
        checking: false,
        installed: data.installed ?? false,
        version: data.version ?? null,
        authenticated: Boolean(data.authenticated),
        installCmd: data.installCmd || "",
        loginCmdDisplay: data.loginCmdDisplay || providers[providerId].cliCommand,
        terminalOutput:
          data.terminalOutput ||
          (data.installed
            ? `${providers[providerId].cliCommand} detected (${data.version || "installed"}) — Auth credentials: ${
                data.authenticated ? "FOUND" : "NOT LOGGED IN YET"
              }`
            : `CLI binary not installed on this machine. Run: ${data.installCmd}`),
        authUrl: data.authUrl || null,
        deviceCode: data.deviceCode || null,
        error: res.ok ? null : data.error || "CLI check failed",
      });

      if (action === "verify" && res.ok) {
        setProviders((prev) => ({
          ...prev,
          [providerId]: {
            ...prev[providerId],
            authMethod: "cli_oauth",
            connected: true,
            apiKeyMasked: data.connection?.apiKeyMasked || `${providers[providerId].name} CLI`,
            accountEmail: data.connection?.accountEmail || "",
          },
        }));
        setStatusBanner(`${providers[providerId].name} CLI successfully verified & linked!`);
      }
    } catch (err) {
      setCliProbe((prev) => ({ ...prev, checking: false, error: (err as Error).message }));
    }
  };

  useEffect(() => {
    if (step === 3 && providers[activeProviderTab].authMethod === "cli_oauth") {
      void runCliAction(activeProviderTab, "check");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, activeProviderTab, providers[activeProviderTab].authMethod]);

  const handleFinish = async () => {
    if (!companyName.trim()) {
      pushToast({ title: "Company name is required", variant: "warning" });
      setStep(1);
      return;
    }
    setLaunching(true);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: companyName.trim(),
          githubOrg: githubOrg.trim(),
          template,
          setupMode,
          customDepartments: setupMode === "custom" ? customDepts.filter((d) => d.name.trim()) : [],
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to complete onboarding");
      }
      await refreshWorkspaceLive();
      router.push("/app/office");
    } catch (err) {
      pushToast({ title: "Onboarding Error", description: (err as Error).message, variant: "destructive" });
    } finally {
      setLaunching(false);
    }
  };

  const activeP = providers[activeProviderTab];

  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">
              {PRODUCT_SHORT_NAME}
            </div>
            <span className="text-sm font-bold">{PRODUCT_NAME} Onboarding</span>
          </Link>
          <Badge variant="outline">Step {step} of 4</Badge>
        </div>

        <Progress value={(step / 4) * 100} className="h-2" />

        {statusBanner && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300 shadow-sm">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              <span>
                {statusBanner}
                {githubOrg ? ` (@${githubOrg}${githubRepoCount > 0 ? ` · ${githubRepoCount} repos` : ""})` : ""}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="text-[11px] font-semibold opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        <Card className="shadow-lg">
          <CardContent className="p-6 sm:p-8 space-y-6">
            {/* Step 1: Workspace Name */}
            {step === 1 && (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold">Name your virtual AI company</h1>
                    <p className="text-xs text-muted-foreground">
                      Your isolated multi-tenant MySQL workspace with private sandboxes, vault, and budget controls.
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="ob-company">
                    Company / Studio Name
                  </label>
                  <Input
                    id="ob-company"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Acme AI Engineering"
                    required
                  />
                </div>
                <div className="flex justify-end">
                  <Button onClick={() => setStep(2)} disabled={!companyName.trim()}>
                    Continue to GitHub <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* Step 2: Real GitHub Connection */}
            {step === 2 && (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <GitBranch className="h-5 w-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold">Connect your GitHub organization</h1>
                    <p className="text-xs text-muted-foreground">
                      Agents open pull requests on feature branches — direct push to main stays locked.
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ob-gh-org">
                      GitHub Organization or Username
                    </label>
                    <Input
                      id="ob-gh-org"
                      value={githubOrg}
                      onChange={(e) => setGithubOrg(e.target.value)}
                      placeholder="e.g. your-github-org"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="ob-gh-pat">
                      GitHub Personal Access Token (Optional — or use 1-Click OAuth below)
                    </label>
                    <Input
                      id="ob-gh-pat"
                      type="password"
                      value={githubPat}
                      onChange={(e) => setGithubPat(e.target.value)}
                      placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-4">
                    <div>
                      <p className="text-xs font-semibold">
                        {githubConnected ? "GitHub Connected" : "Connect GitHub Repository Access"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Encrypted with AES-256-GCM. You can also connect or change this later in Connectors.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={githubConnected ? "success" : "outline"}
                        disabled={savingGithub || !githubOrg.trim()}
                        onClick={() => void handleSaveGitHubPat()}
                      >
                        {githubConnected ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                          </>
                        ) : savingGithub ? (
                          "Connecting..."
                        ) : (
                          "Save GitHub Link"
                        )}
                      </Button>
                      <a
                        href="/api/github/oauth/start?redirect=onboarding"
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                      >
                        OAuth Connect <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(1)}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <Button onClick={() => setStep(3)}>
                    {githubConnected ? "Continue to AI Providers" : "Skip for now"} <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* Step 3: Real BYOK AI Providers */}
            {step === 3 && (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold">Connect your AI Providers (BYOK)</h1>
                    <p className="text-xs text-muted-foreground">
                      Enter your own Anthropic, OpenAI, or Google Gemini API keys. Encrypted with AES-256-GCM; zero markup.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5 text-xs">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                  <span>
                    Keys are validated live against the provider API and stored encrypted in your private MySQL workspace vault.
                  </span>
                </div>

                {/* Provider Selector Cards */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {(["anthropic", "openai", "google"] as LLMProviderId[]).map((pid) => {
                    const p = providers[pid];
                    const active = activeProviderTab === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => setActiveProviderTab(pid)}
                        className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all ${
                          active
                            ? "border-primary bg-primary/[0.06] shadow-sm ring-1 ring-primary/40"
                            : "border-border bg-card hover:border-primary/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold">{p.name}</span>
                          <span
                            className={`h-2 w-2 rounded-full ${p.connected ? "bg-emerald-500" : "bg-slate-400"}`}
                          />
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>{p.authMethod === "cli_oauth" ? "CLI Subscription" : "BYOK API Key"}</span>
                          <Badge variant={p.connected ? "green" : "grey"} className="text-[9px] px-1.5 py-0">
                            {p.connected ? "Connected" : "Not set"}
                          </Badge>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Active Provider Input Card */}
                <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">{activeP.name}</h3>
                      {activeP.connected && (
                        <p className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                          {activeP.authMethod === "cli_oauth"
                            ? `CLI Linked: ${activeP.accountEmail}`
                            : `Saved: ${activeP.apiKeyMasked || "Encrypted in Vault"}`}
                        </p>
                      )}
                    </div>

                    {/* Dual-Auth Switcher: BYOK API Key vs CLI Login */}
                    <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          setProviders((prev) => ({
                            ...prev,
                            [activeProviderTab]: { ...prev[activeProviderTab], authMethod: "api_key" },
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                          activeP.authMethod === "api_key"
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <KeyRound className="h-3 w-3" /> API Key (BYOK)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setProviders((prev) => ({
                            ...prev,
                            [activeProviderTab]: { ...prev[activeProviderTab], authMethod: "cli_oauth" },
                          }))
                        }
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                          activeP.authMethod === "cli_oauth"
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Terminal className="h-3 w-3" /> CLI Login (Subscription)
                      </button>
                    </div>
                  </div>

                  {activeP.authMethod === "api_key" ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">Direct API Key (encrypted with AES-256-GCM)</span>
                        <a
                          href={activeP.portalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        >
                          Get API Key <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <Input
                            type={showKeys[activeProviderTab] ? "text" : "password"}
                            value={activeP.apiKey}
                            onChange={(e) =>
                              setProviders((prev) => ({
                                ...prev,
                                [activeProviderTab]: { ...prev[activeProviderTab], apiKey: e.target.value },
                              }))
                            }
                            placeholder={activeP.keyPlaceholder}
                            className="pr-9 font-mono text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowKeys((prev) => ({ ...prev, [activeProviderTab]: !prev[activeProviderTab] }))
                            }
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            aria-label="Toggle API key visibility"
                          >
                            {showKeys[activeProviderTab] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                        <Button
                          type="button"
                          disabled={activeP.saving || !activeP.apiKey.trim()}
                          onClick={() => void handleValidateAndSaveProvider(activeProviderTab)}
                        >
                          {activeP.saving ? "Validating..." : "Validate & Save Key"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Live Server/Sandbox CLI Status Terminal */}
                      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs text-slate-200 space-y-2">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400">Live CLI Sandbox Probe ({activeP.cliCommand})</span>
                          {cliProbe.checking ? (
                            <span className="text-amber-400">Checking host CLI...</span>
                          ) : cliProbe.installed ? (
                            <span className="text-emerald-400">
                              ● Installed {cliProbe.version ? `(${cliProbe.version})` : ""}
                            </span>
                          ) : cliProbe.installed === false ? (
                            <span className="text-rose-400">● Not Installed on Host</span>
                          ) : null}
                        </div>

                        <pre className="whitespace-pre-wrap text-[11px] leading-relaxed text-emerald-300 max-h-36 overflow-y-auto">
                          {cliProbe.terminalOutput || `$ ${activeP.cliCommand}`}
                        </pre>

                        {cliProbe.deviceCode && (
                          <div className="flex items-center justify-between rounded-lg bg-slate-900 px-3 py-2 border border-emerald-500/30">
                            <span className="text-slate-400">Device Code:</span>
                            <strong className="text-sm tracking-widest text-emerald-300">{cliProbe.deviceCode}</strong>
                          </div>
                        )}

                        {cliProbe.authUrl && (
                          <a
                            href={cliProbe.authUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-sans text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                          >
                            Open {activeP.name} OAuth Login <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>

                      {cliProbe.installed === false && cliProbe.installCmd && (
                        <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
                          <span className="font-mono text-[11px]">{cliProbe.installCmd}</span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(cliProbe.installCmd);
                              setStatusBanner(`Copied install command: ${cliProbe.installCmd}`);
                            }}
                            className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                          >
                            <Copy className="h-3 w-3" /> Copy Install Cmd
                          </button>
                        </div>
                      )}

                      {cliProbe.error && (
                        <p className="text-xs font-medium text-destructive">{cliProbe.error}</p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={cliProbe.checking}
                            onClick={() => void runCliAction(activeProviderTab, "check")}
                          >
                            Re-check CLI Status
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={cliProbe.checking || cliProbe.installed === false}
                            onClick={() => void runCliAction(activeProviderTab, "start_login")}
                          >
                            <Terminal className="h-3.5 w-3.5" /> Run `{activeP.cliCommand}`
                          </Button>
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          disabled={cliProbe.checking || !cliProbe.authenticated}
                          onClick={() => void runCliAction(activeProviderTab, "verify")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Verify &amp; Link CLI Session
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(2)}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <Button onClick={() => setStep(4)}>
                    Continue to Office Setup <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* Step 4: Office Structure */}
            {step === 4 && (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Rocket className="h-5 w-5" />
                  </div>
                  <div>
                    <h1 className="text-xl font-bold">Choose how to initialize your office</h1>
                    <p className="text-xs text-muted-foreground">
                      Start completely blank, define your own custom departments, or load a starter blueprint.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {(
                    [
                      { id: "blank", title: "Start Blank (Clean)", desc: "Empty workspace — create departments & hire agents yourself." },
                      { id: "custom", title: "Custom Builder", desc: "Define your first custom department right now." },
                      { id: "template", title: "Starter Blueprint", desc: "Pre-create standard Startup / Agency departments." },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSetupMode(m.id)}
                      className={`rounded-xl border p-3.5 text-left transition-all ${
                        setupMode === m.id
                          ? "border-primary bg-primary/[0.06] ring-1 ring-primary/40"
                          : "border-border hover:border-primary/40"
                      }`}
                    >
                      <p className="text-xs font-bold">{m.title}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">{m.desc}</p>
                    </button>
                  ))}
                </div>

                {setupMode === "template" && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {(Object.keys(ONBOARDING_TEMPLATES) as TemplateKey[]).map((key) => {
                      const t = ONBOARDING_TEMPLATES[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setTemplate(key)}
                          className={`rounded-xl border p-3.5 text-left transition-all ${
                            template === key ? "border-primary bg-primary/[0.06]" : "border-border"
                          }`}
                        >
                          <p className="text-xs font-bold">{key}</p>
                          <p className="mt-1 text-[11px] text-muted-foreground">{t.tagline}</p>
                          <p className="mt-2 text-[10px] text-muted-foreground">
                            Creates {t.departments.length} departments with one lead agent each:{" "}
                            {t.departments.map((d) => d.name).join(", ")}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}

                {setupMode === "custom" && (
                  <div className="space-y-3">
                    {customDepts.map((dept, idx) => (
                      <div key={idx} className="rounded-xl border border-border p-3.5 space-y-2">
                        <div className="flex items-center gap-2">
                          <Input
                            value={dept.name}
                            onChange={(e) =>
                              setCustomDepts((prev) =>
                                prev.map((d, i) => (i === idx ? { ...d, name: e.target.value } : d))
                              )
                            }
                            placeholder="Department Name (e.g. Engineering)"
                            className="h-8 text-xs"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setCustomDepts((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <Input
                          value={dept.purpose}
                          onChange={(e) =>
                            setCustomDepts((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, purpose: e.target.value } : d))
                            )
                          }
                          placeholder="Department purpose..."
                          className="h-8 text-xs"
                        />
                      </div>
                    ))}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setCustomDepts((prev) => [
                          ...prev,
                          { name: "", purpose: "", agents: [] },
                        ])
                      }
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Department
                    </Button>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(3)}>
                    <ArrowLeft className="h-4 w-4" /> Back
                  </Button>
                  <Button disabled={launching} onClick={() => void handleFinish()}>
                    <Rocket className="h-4 w-4" />
                    {launching ? "Provisioning Workspace..." : "Launch Real Workspace"}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
