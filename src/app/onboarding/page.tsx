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
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";
import { ONBOARDING_TEMPLATES } from "@/lib/blueprints";
import { Badge, Button, Card, CardContent, Input, Progress } from "@/components/ui/primitives";
import { CliLoginPanel } from "@/components/providers/cli-login-panel";
import { ModelPicker } from "@/components/ui/model-picker";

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
  const [teamModel, setTeamModel] = useState<string | null>(null);
  const [activeProviderTab, setActiveProviderTab] = useState<LLMProviderId>("anthropic");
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
      cliCommand: "claude setup-token",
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
      defaultPlan: "Gemini API key (BYOK)",
      keyPlaceholder: "AIzaSy...",
      portalUrl: "https://aistudio.google.com/apikey",
      apiKey: "",
      apiKeyMasked: "",
      accountEmail: "",
      subscriptionPlan: "Gemini API key (BYOK)",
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
              authMethod?: "api_key" | "cli_oauth";
              accountEmail?: string;
            }[]) {
              if (p.providerId === "anthropic" || p.providerId === "openai" || p.providerId === "google") {
                const connected = p.status === "connected";
                next[p.providerId] = {
                  ...next[p.providerId],
                  connected,
                  apiKeyMasked: p.apiKeyMasked || "",
                  accountEmail: p.accountEmail || "",
                  ...(connected && p.authMethod ? { authMethod: p.authMethod } : {}),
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
          defaultModel: teamModel ?? undefined,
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
                            ? `CLI signed in${activeP.accountEmail ? `: ${activeP.accountEmail}` : ""}`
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
                    <CliLoginPanel
                      key={activeProviderTab}
                      providerId={activeProviderTab}
                      providerName={activeP.name}
                      onLinked={(connection) => {
                        setProviders((prev) => ({
                          ...prev,
                          [activeProviderTab]: {
                            ...prev[activeProviderTab],
                            authMethod: "cli_oauth",
                            connected: true,
                            apiKeyMasked: connection.apiKeyMasked || `${prev[activeProviderTab].name} CLI`,
                            accountEmail: connection.accountEmail || "",
                          },
                        }));
                        setStatusBanner(`${providers[activeProviderTab].name} CLI signed in and verified for this workspace!`);
                      }}
                    />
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

                {setupMode !== "blank" && (
                  <div className="space-y-1.5 rounded-xl border border-border p-3">
                    <label className="text-xs font-semibold" htmlFor="onb-team-model">Default model for your AI team</label>
                    <ModelPicker
                      id="onb-team-model"
                      value={teamModel}
                      onChange={(id) => setTeamModel(id)}
                      allowClear
                      clearLabel="Automatic (best balanced model you have)"
                    />
                    <p className="text-[11px] text-muted-foreground">Only models your connected providers offer are listed. You can change any agent&apos;s model later.</p>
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
