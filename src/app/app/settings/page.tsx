"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  User,
  Shield,
  CreditCard,
  Users,
  Bell,
  ScrollText,
  FileBarChart2,
  CheckCircle2,
  KeyRound,
  Download,
  Plus,
  Terminal,
  RefreshCw,
  Unlink,
  ExternalLink,
  ShieldCheck,
  Cpu,
  Copy,
} from "lucide-react";
import { useWorkspaceStore, type NotificationSettings } from "@/lib/store";
import { apiRequest } from "@/lib/api-client";
import { BillingUpgradePanel } from "@/components/settings/billing-upgrade-panel";
import { ProviderSubscriptionsPanel } from "@/components/settings/provider-subscriptions-panel";
import { PRODUCT_NAME } from "@/lib/config";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Select,
  Switch,
} from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { formatCurrency, formatRelativeTime, formatTokens } from "@/lib/utils";
import type { TeamRole, AIProviderId, AIAuthMethod } from "@/lib/types";

type SettingsTab = "profile" | "security" | "billing" | "team" | "notifications" | "audit" | "reports";
type CliProviderId = "anthropic" | "openai" | "google";

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "profile", label: "Profile & 2FA", icon: User },
  { id: "security", label: "Security", icon: Shield },
  { id: "billing", label: "Billing", icon: CreditCard },
  { id: "team", label: "Team Members", icon: Users },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "audit", label: "Audit Log", icon: ScrollText },
  { id: "reports", label: "Reports", icon: FileBarChart2 },
];

const CLI_PROVIDERS: CliProviderId[] = ["anthropic", "openai", "google"];
const isCliProvider = (id: AIProviderId | null): id is CliProviderId => !!id && (CLI_PROVIDERS as string[]).includes(id);

interface CliProbeState {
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
}

const EMPTY_PROBE: CliProbeState = {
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
};

interface WeeklyReportSummary {
  generatedAt: string;
  workspace: string;
  plan: string;
  summary: {
    departments: number;
    agents: number;
    avgHrScore: number;
    tasksInReviewOrDone: number;
    totalTasks: number;
    pendingApprovals: number;
    sandboxRuns: number;
    totalTokens: number;
    apiSpendUsd: number;
    storageUsedGb: number;
    storageQuotaGb: number;
  };
  hrEvaluationsCount: number;
}

interface TwoFactorStatus {
  totpEnabled: boolean;
  twoFactorVerified: boolean;
  setup: { base32: string; otpauthUrl: string } | null;
}

function TwoFactorCard() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    const res = await apiRequest<TwoFactorStatus>("/api/auth/2fa");
    if (res.ok && res.data) {
      setStatus(res.data);
      setLoadError(null);
    } else {
      setLoadError(res.error ?? "Could not load 2FA status.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const enroll = async () => {
    if (!status?.setup || !/^\d{6}$/.test(code.trim())) return;
    setSubmitting(true);
    const res = await apiRequest("/api/auth/2fa", {
      method: "POST",
      body: { code: code.trim(), setupSecret: status.setup.base32, enable: true },
    });
    setSubmitting(false);
    if (!res.ok) {
      pushToast({ title: "2FA not enabled", description: res.error, variant: "destructive" });
      return;
    }
    setCode("");
    pushToast({ title: "2FA Enabled", description: "Your authenticator app is now required for Red approvals.", variant: "success" });
    await load();
    void useWorkspaceStore.getState().refreshWorkspaceLive();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Two-Factor Authentication (2FA)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {loadError && <p className="font-medium text-destructive">{loadError}</p>}
        {!status && !loadError && <p className="text-muted-foreground">Loading 2FA status...</p>}
        {status?.totpEnabled && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 p-3.5 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Authenticator app (TOTP) is enabled for your account
              {status.twoFactorVerified ? " and verified for this session." : "."}
            </span>
          </div>
        )}
        {status && !status.totpEnabled && status.setup && (
          <div className="space-y-3 rounded-xl border border-border p-4">
            <div>
              <p className="font-semibold">Set up an authenticator app (TOTP)</p>
              <p className="mt-0.5 text-muted-foreground">
                Required for Red-level production approvals. Add this secret to your authenticator app, then enter the 6-digit code it shows.
              </p>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
              <code className="break-all font-mono text-[11px]">{status.setup.base32}</code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(status.setup?.base32 ?? "");
                  pushToast({ title: "Secret copied" });
                }}
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary hover:underline"
              >
                <Copy className="h-3 w-3" /> Copy
              </button>
            </div>
            <a href={status.setup.otpauthUrl} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
              Open in authenticator app <ExternalLink className="h-3 w-3" />
            </a>
            <div className="flex gap-2">
              <Input
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                className="w-36 font-mono"
              />
              <Button size="sm" disabled={submitting || code.length !== 6} onClick={() => void enroll()}>
                {submitting ? "Verifying..." : "Verify & Enable"}
              </Button>
            </div>
          </div>
        )}
        {status && !status.totpEnabled && !status.setup && (
          <p className="text-muted-foreground">2FA is enrolled but not yet active for this session. Sign in again to verify.</p>
        )}
      </CardContent>
    </Card>
  );
}

function SettingsContent() {
  const searchParams = useSearchParams();
  const company = useWorkspaceStore((s) => s.company);
  const currentUser = useWorkspaceStore((s) => s.currentUser);
  const teamMembers = useWorkspaceStore((s) => s.teamMembers);
  const auditLog = useWorkspaceStore((s) => s.auditLog);
  const notificationSettings = useWorkspaceStore((s) => s.notificationSettings);
  const updateNotificationSetting = useWorkspaceStore((s) => s.updateNotificationSetting);
  const updateCompanyProfile = useWorkspaceStore((s) => s.updateCompanyProfile);
  const inviteTeamMember = useWorkspaceStore((s) => s.inviteTeamMember);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const discordConnection = useWorkspaceStore((s) => s.discordConnection);
  const githubInstallation = useWorkspaceStore((s) => s.githubInstallation);

  const aiConnections = useWorkspaceStore((s) => s.aiConnections);
  const updateAIProviderAuth = useWorkspaceStore((s) => s.updateAIProviderAuth);
  const refreshCLISession = useWorkspaceStore((s) => s.refreshCLISession);
  const disconnectAIProvider = useWorkspaceStore((s) => s.disconnectAIProvider);

  const paramTab = searchParams.get("tab") as SettingsTab | null;
  const [tab, setTab] = useState<SettingsTab>(paramTab && TABS.some((t) => t.id === paramTab) ? paramTab : "profile");
  const [companyNameDraft, setCompanyNameDraft] = useState(company.name);

  useEffect(() => {
    setCompanyNameDraft(company.name);
  }, [company.name]);

  useEffect(() => {
    if (paramTab && TABS.some((t) => t.id === paramTab)) {
      setTab(paramTab);
    }
  }, [paramTab]);

  const [auditSearch, setAuditSearch] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("Approver");
  const [inviting, setInviting] = useState(false);

  // AI Connection configuration modal state
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState<AIProviderId | null>(null);
  const [selectedAuthMethod, setSelectedAuthMethod] = useState<AIAuthMethod>("api_key");
  const [modalApiKey, setModalApiKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [cliProbe, setCliProbe] = useState<CliProbeState>(EMPTY_PROBE);

  // Weekly report (real numbers from GET /api/reports/weekly?format=json)
  const [report, setReport] = useState<WeeklyReportSummary | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  const loadReport = useCallback(async () => {
    setReportLoading(true);
    const res = await apiRequest<WeeklyReportSummary>("/api/reports/weekly?format=json");
    setReportLoading(false);
    if (res.ok && res.data) {
      setReport(res.data);
      setReportError(null);
    } else {
      setReportError(res.error ?? "Could not generate the report.");
    }
  }, []);

  useEffect(() => {
    if (tab === "reports" && !report && !reportLoading) void loadReport();
  }, [tab, report, reportLoading, loadReport]);

  const activeEditingConnection = aiConnections.find((c) => c.providerId === editingProviderId);
  const editingName = activeEditingConnection?.name ?? activeEditingConnection?.providerName ?? editingProviderId ?? "AI Provider";

  const runCliAction = useCallback(
    async (providerId: CliProviderId, action: "check" | "start_login" | "verify") => {
      setCliProbe((prev) => ({ ...prev, checking: true, error: null }));
      const res = await fetch("/api/providers/cli-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ provider: providerId, action }),
      }).catch((err: Error) => err);
      if (res instanceof Error) {
        setCliProbe((prev) => ({ ...prev, checking: false, error: res.message }));
        return;
      }
      const data = await res.json().catch(() => ({}));
      setCliProbe({
        checking: false,
        installed: data.installed ?? false,
        version: data.version ?? null,
        authenticated: Boolean(data.authenticated),
        installCmd: data.installCmd || "",
        loginCmdDisplay: data.loginCmdDisplay || "",
        terminalOutput:
          data.terminalOutput ||
          (data.installed
            ? `${data.loginCmdDisplay || providerId} detected (${data.version || "installed"}) — credentials ${
                data.authenticated ? "found" : "not found yet"
              }`
            : data.installCmd
            ? `CLI not installed on this server. Install with: ${data.installCmd}`
            : ""),
        authUrl: data.authUrl || null,
        deviceCode: data.deviceCode || null,
        error: res.ok ? null : data.error || "CLI request failed",
      });
      if (action === "verify" && res.ok) {
        pushToast({
          title: `${editingName} CLI session linked`,
          description: data.connection?.accountEmail ? `Signed in as ${data.connection.accountEmail}.` : undefined,
          variant: "success",
        });
        setProviderModalOpen(false);
        await useWorkspaceStore.getState().refreshWorkspaceLive();
      }
    },
    [editingName, pushToast]
  );

  const openProviderModal = (providerId: AIProviderId) => {
    const conn = aiConnections.find((c) => c.providerId === providerId);
    if (!conn) return;
    setEditingProviderId(providerId);
    setSelectedAuthMethod(conn.authMethod);
    setModalApiKey("");
    setCliProbe(EMPTY_PROBE);
    setProviderModalOpen(true);
  };

  useEffect(() => {
    if (providerModalOpen && selectedAuthMethod === "cli_oauth" && isCliProvider(editingProviderId)) {
      void runCliAction(editingProviderId, "check");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerModalOpen, selectedAuthMethod, editingProviderId]);

  const saveApiKey = async () => {
    if (!editingProviderId || !modalApiKey.trim()) return;
    setSavingKey(true);
    const ok = await updateAIProviderAuth(editingProviderId, "api_key", { rawApiKey: modalApiKey.trim() });
    setSavingKey(false);
    if (ok) {
      setModalApiKey("");
      setProviderModalOpen(false);
    }
  };

  const filteredAudit = auditLog.filter(
    (entry) =>
      !auditSearch.trim() ||
      `${entry.actor} ${entry.action} ${entry.target} ${entry.approvedBy}`.toLowerCase().includes(auditSearch.toLowerCase())
  );

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-xs text-muted-foreground">
          Manage your profile, 2FA, AI provider credentials, plan & storage quota, team roles, notifications, audit log, and executive reports.
        </p>
      </div>

      {/* Horizontal Tab Bar */}
      <div className="flex flex-wrap gap-1.5 border-b border-border pb-2" role="tablist">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                tab === t.id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* PROFILE & 2FA */}
      {tab === "profile" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Owner Profile</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="prof-name">
                  Full Name
                </label>
                <Input id="prof-name" value={currentUser?.name || ""} disabled readOnly />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="prof-email">
                  Work Email
                </label>
                <Input id="prof-email" value={currentUser?.email || ""} disabled readOnly />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="prof-company">
                  Company Name
                </label>
                <Input
                  id="prof-company"
                  value={companyNameDraft}
                  onChange={(e) => setCompanyNameDraft(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                disabled={!companyNameDraft.trim() || companyNameDraft.trim() === company.name}
                onClick={() => void updateCompanyProfile(companyNameDraft)}
              >
                Save Changes
              </Button>
            </CardContent>
          </Card>

          <TwoFactorCard />
        </div>
      )}

      {/* SECURITY */}
      {tab === "security" && (
        <div className="space-y-5">
          {/* Real-Time Per-Provider Subscriptions, Token Quotas, Rate Limits & Login/Logout */}
          <ProviderSubscriptionsPanel />
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-primary" /> AI Provider Connections & Credentials
              </CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                Switch each provider between a direct BYOK API key and a verified official CLI subscription session.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {aiConnections.length === 0 && (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  No AI providers connected yet. Connect one above to let agents run.
                </div>
              )}
              {aiConnections.map((conn) => {
                const isCli = conn.authMethod === "cli_oauth";
                const sessionStatus = conn.cliSessionStatus ?? conn.status;
                const isExpiring = sessionStatus === "expiring_soon";
                const isDisconnected = sessionStatus === "disconnected";
                const expiresDate = conn.sessionExpiresAt ? new Date(conn.sessionExpiresAt) : null;

                return (
                  <div
                    key={conn.providerId}
                    className="flex flex-col gap-3 rounded-xl border border-border p-4 text-xs transition-colors hover:border-primary/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Cpu className="h-4 w-4 text-primary" />
                        <span className="text-sm font-bold text-foreground">{conn.providerName ?? conn.name}</span>
                        <Badge variant={isCli ? "blue" : "outline"} className="font-mono text-[10px]">
                          {isCli ? "CLI Session" : "API Key (BYOK)"}
                        </Badge>
                        <Badge variant={isDisconnected ? "grey" : isExpiring ? "yellow" : "green"} className="text-[10px]">
                          {isDisconnected ? "Disconnected" : isExpiring ? "Expiring Soon" : "Connected"}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                        {isCli ? (
                          <>
                            {conn.subscriptionPlan && (
                              <span>
                                Plan: <strong className="text-foreground">{conn.subscriptionPlan}</strong>
                              </span>
                            )}
                            {conn.accountEmail && <span>Account: {conn.accountEmail}</span>}
                            {conn.cliCommand && (
                              <span>
                                CLI: <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-primary">{conn.cliCommand}</code>
                              </span>
                            )}
                            {expiresDate && !Number.isNaN(expiresDate.getTime()) && (
                              <span className={isExpiring ? "font-semibold text-amber-600 dark:text-amber-400" : ""}>
                                Session expires: {expiresDate.toLocaleDateString()}
                              </span>
                            )}
                          </>
                        ) : (
                          <span>
                            Key:{" "}
                            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                              {conn.apiKeyMasked || "not set"}
                            </code>
                          </span>
                        )}
                        {(conn.lastValidatedAt || conn.connectedAt) && (
                          <span>Updated {formatRelativeTime(conn.lastValidatedAt || conn.connectedAt)}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => openProviderModal(conn.providerId)}>
                        {isDisconnected ? "Reconnect" : isCli ? "Switch Auth Method" : "Rotate Key / Switch"}
                      </Button>

                      {isCli && !isDisconnected && (
                        <Button size="sm" variant="secondary" onClick={() => void refreshCLISession(conn.providerId)}>
                          <RefreshCw className="mr-1 h-3.5 w-3.5" /> Refresh Session
                        </Button>
                      )}

                      {!isDisconnected && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Disconnect ${conn.providerName ?? conn.name}`}
                          onClick={() => void disconnectAIProvider(conn.providerId)}
                        >
                          <Unlink className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Connected Control Channels</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-xl bg-muted/40 p-3">
                <div>
                  <p className="font-semibold">Current dashboard session</p>
                  <p className="text-muted-foreground">
                    {currentUser ? `${currentUser.name} · ${currentUser.email} · ${currentUser.role}` : "—"}
                  </p>
                </div>
                <Badge variant="green">Active</Badge>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-muted/40 p-3">
                <div>
                  <p className="font-semibold">
                    Discord Bot{discordConnection?.guildName ? ` (${discordConnection.guildName})` : ""}
                  </p>
                  <p className="text-muted-foreground">
                    {discordConnection?.connected
                      ? discordConnection.lastHeartbeatAt
                        ? `Last heartbeat ${formatRelativeTime(discordConnection.lastHeartbeatAt)}`
                        : "Connected — no heartbeat received yet"
                      : "Not connected"}
                  </p>
                </div>
                <Badge variant={discordConnection?.connected ? "green" : "grey"}>
                  {discordConnection?.connected ? "Connected" : "Not connected"}
                </Badge>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-muted/40 p-3">
                <div>
                  <p className="font-semibold">
                    GitHub{githubInstallation?.org ? ` (${githubInstallation.org})` : ""}
                  </p>
                  <p className="text-muted-foreground">
                    {githubInstallation
                      ? `${githubInstallation.connectedRepos.length} repositories · updated ${formatRelativeTime(githubInstallation.updatedAt)}`
                      : "Not connected"}
                  </p>
                </div>
                <Badge variant={githubInstallation?.status === "active" ? "green" : "grey"}>
                  {githubInstallation ? githubInstallation.status : "Not connected"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* BILLING */}
      {tab === "billing" && <BillingUpgradePanel />}

      {/* TEAM MEMBERS */}
      {tab === "team" && (
        <Card className="overflow-hidden">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Team Members & Roles ({teamMembers.length})</CardTitle>
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <Plus className="h-4 w-4" /> Invite Member
            </Button>
          </CardHeader>
          {teamMembers.length === 0 ? (
            <div className="border-t border-border p-6 text-center text-xs text-muted-foreground">No team members found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-border bg-muted/50 text-[11px] uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Member</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">2FA Status</th>
                    <th className="px-4 py-3">Last Active</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {teamMembers.map((tm) => (
                    <tr key={tm.id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold">{tm.name}</p>
                        <p className="text-[11px] text-muted-foreground">{tm.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={tm.role === "Owner" ? "purple" : tm.role === "Admin" ? "default" : "secondary"}>
                          {tm.role}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={tm.twoFactorEnabled ? "green" : "yellow"}>
                          {tm.twoFactorEnabled ? "Enabled" : "Not set"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{tm.lastActive}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* NOTIFICATIONS */}
      {tab === "notifications" && (
        <Card>
          <CardHeader>
            <CardTitle>Notification Routing (Dashboard vs Discord vs Email)</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Changes are recorded in the audit log. Preferences are not yet stored server-side, so they reset on reload.
            </p>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="py-3">Event Type</th>
                  <th className="py-3 text-center">Dashboard</th>
                  <th className="py-3 text-center">Discord</th>
                  <th className="py-3 text-center">Email</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(
                  [
                    { key: "approvals", label: "Pending Approvals (Green/Yellow/Red)" },
                    { key: "stuckAgents", label: "Stuck Agent & Retry Loop Alerts" },
                    { key: "budgetWarnings", label: "Budget Warnings & Auto-Pause" },
                    { key: "weeklyReports", label: "Weekly Executive Report" },
                  ] as { key: keyof NotificationSettings; label: string }[]
                ).map((row) => (
                  <tr key={row.key}>
                    <td className="py-3.5 font-medium">{row.label}</td>
                    {(["dashboard", "discord", "email"] as const).map((ch) => (
                      <td key={ch} className="py-3.5 text-center">
                        <div className="inline-flex justify-center">
                          <Switch
                            checked={notificationSettings[row.key][ch]}
                            onCheckedChange={(v) => void updateNotificationSetting(row.key, ch, v)}
                            ariaLabel={`${row.label} via ${ch}`}
                          />
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* AUDIT LOG */}
      {tab === "audit" && (
        <Card className="overflow-hidden">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
            <CardTitle>Audit Log ({filteredAudit.length})</CardTitle>
            <Input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search actor, action, target..."
              className="w-64"
            />
          </CardHeader>
          {filteredAudit.length === 0 ? (
            <div className="border-t border-border p-6 text-center text-xs text-muted-foreground">
              {auditLog.length === 0 ? "No audit events recorded yet." : "No entries match your search."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-border bg-muted/50 text-[11px] uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">When</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Target</th>
                    <th className="px-4 py-3">Approved By</th>
                    <th className="px-4 py-3">Channel</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredAudit.map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatRelativeTime(entry.timestamp)}</td>
                      <td className="px-4 py-3 font-semibold">{entry.actor}</td>
                      <td className="px-4 py-3">{entry.action}</td>
                      <td className="px-4 py-3 text-muted-foreground">{entry.target}</td>
                      <td className="px-4 py-3">{entry.approvedBy}</td>
                      <td className="px-4 py-3">
                        <Badge variant="outline">{entry.channel}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* WEEKLY REPORT (live) */}
      {tab === "reports" && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b border-border">
            <div>
              <CardTitle>Executive Report</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                {report ? `Generated ${new Date(report.generatedAt).toLocaleString()} from live workspace data` : "Generated on demand from live workspace data"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={reportLoading} onClick={() => void loadReport()}>
                <RefreshCw className="h-3.5 w-3.5" /> {reportLoading ? "Generating..." : "Regenerate"}
              </Button>
              <a href="/api/reports/weekly?format=md" download>
                <Button size="sm" variant="outline">
                  <Download className="h-3.5 w-3.5" /> Markdown (.md)
                </Button>
              </a>
              <a href="/api/reports/weekly?format=json" download>
                <Button size="sm">
                  <Download className="h-3.5 w-3.5" /> JSON (.json)
                </Button>
              </a>
            </div>
          </CardHeader>
          <CardContent className="p-6">
            {reportError && <p className="text-xs font-medium text-destructive">{reportError}</p>}
            {!report && !reportError && <p className="text-xs text-muted-foreground">Generating report...</p>}
            {report && (
              <div className="mx-auto max-w-2xl space-y-5 rounded-2xl border border-border bg-muted/20 p-6 text-xs">
                <div className="flex items-center justify-between border-b border-border pb-4">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">{PRODUCT_NAME} · Executive Report</p>
                    <h3 className="mt-0.5 text-lg font-bold">{report.workspace} — Operations Summary</h3>
                  </div>
                  <Badge variant="outline">{report.plan} plan</Badge>
                </div>

                <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-3">
                  {[
                    { label: "Tasks in Review/Done", value: `${report.summary.tasksInReviewOrDone}/${report.summary.totalTasks}` },
                    { label: "API Spend (BYOK)", value: formatCurrency(report.summary.apiSpendUsd) },
                    { label: "Avg Brief Score", value: report.summary.agents > 0 ? `${report.summary.avgHrScore}/100` : "—" },
                    { label: "Pending Approvals", value: String(report.summary.pendingApprovals) },
                    { label: "Sandbox Runs", value: String(report.summary.sandboxRuns) },
                    { label: "Tokens Processed", value: formatTokens(report.summary.totalTokens) },
                  ].map((kpi) => (
                    <div key={kpi.label} className="rounded-xl border border-border bg-card p-3">
                      <p className="text-muted-foreground">{kpi.label}</p>
                      <p className="mt-1 text-xl font-bold">{kpi.value}</p>
                    </div>
                  ))}
                </div>

                <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                  <li>
                    {report.summary.departments} departments · {report.summary.agents} agents · {report.hrEvaluationsCount} HR evaluations on record
                  </li>
                  <li>
                    Storage: {report.summary.storageUsedGb} GB of {report.summary.storageQuotaGb} GB
                  </li>
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Invite Team Member Modal */}
      <Dialog open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite Team Member">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!inviteName.trim() || !inviteEmail.trim()) return;
            setInviting(true);
            const ok = await inviteTeamMember(inviteName.trim(), inviteEmail.trim(), inviteRole);
            setInviting(false);
            if (!ok) return;
            setInviteName("");
            setInviteEmail("");
            setInviteOpen(false);
          }}
          className="space-y-3.5"
        >
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="inv-name">
              Full Name
            </label>
            <Input id="inv-name" required value={inviteName} onChange={(e) => setInviteName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="inv-email">
              Email Address
            </label>
            <Input id="inv-email" type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium" htmlFor="inv-role">
              Role
            </label>
            <Select id="inv-role" className="w-full" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TeamRole)}>
              <option value="Owner">Owner (Full access + Billing)</option>
              <option value="Admin">Admin (Manage agents & connectors)</option>
              <option value="Approver">Approver (Approve Green/Yellow/Red items)</option>
              <option value="Viewer">Viewer (Read-only)</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={inviting}>
              {inviting ? "Sending..." : "Send Invite"}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* AI Provider Auth Configuration Modal */}
      <Dialog
        open={providerModalOpen}
        onClose={() => setProviderModalOpen(false)}
        title={`Configure ${editingName}`}
        description="Choose whether agents using this provider consume a direct BYOK API key or a verified official CLI subscription session."
        className="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          {/* Method Selector Tabs */}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/30 p-1">
            <button
              type="button"
              onClick={() => setSelectedAuthMethod("api_key")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                selectedAuthMethod === "api_key" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" /> API Key (BYOK)
            </button>
            <button
              type="button"
              disabled={!isCliProvider(editingProviderId)}
              onClick={() => setSelectedAuthMethod("cli_oauth")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                selectedAuthMethod === "cli_oauth" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" /> CLI Subscription
            </button>
          </div>

          {selectedAuthMethod === "api_key" ? (
            <div className="space-y-3 rounded-xl border border-border bg-card p-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold" htmlFor="cfg-api-key">
                  Secret API Key
                </label>
                <Input
                  id="cfg-api-key"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    editingProviderId === "anthropic" ? "sk-ant-api03-..." : editingProviderId === "openai" ? "sk-proj-..." : "Paste API key"
                  }
                  value={modalApiKey}
                  onChange={(e) => setModalApiKey(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">
                  {activeEditingConnection?.apiKeyMasked && activeEditingConnection.authMethod === "api_key"
                    ? `Current key: ${activeEditingConnection.apiKeyMasked}. `
                    : ""}
                  The key is encrypted server-side and billed directly by the provider.
                </p>
              </div>
              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <Button type="button" variant="outline" onClick={() => setProviderModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" disabled={savingKey || !modalApiKey.trim()} onClick={() => void saveApiKey()}>
                  {savingKey ? "Validating..." : "Validate & Save Key"}
                </Button>
              </div>
            </div>
          ) : isCliProvider(editingProviderId) ? (
            <div className="space-y-3 rounded-xl border border-border bg-card p-3.5">
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Server CLI status ({cliProbe.loginCmdDisplay || activeEditingConnection?.cliCommand || editingProviderId})</span>
                  {cliProbe.checking ? (
                    <span className="text-amber-400">Checking...</span>
                  ) : cliProbe.installed ? (
                    <span className="text-emerald-400">● Installed {cliProbe.version ? `(${cliProbe.version})` : ""}</span>
                  ) : cliProbe.installed === false ? (
                    <span className="text-rose-400">● Not installed</span>
                  ) : null}
                </div>
                <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap leading-relaxed text-emerald-300">
                  {cliProbe.terminalOutput || (cliProbe.checking ? "Probing CLI..." : "")}
                </pre>
                {cliProbe.deviceCode && (
                  <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-slate-900 px-3 py-2">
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
                    Open sign-in page <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>

              {cliProbe.installed === false && cliProbe.installCmd && (
                <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                  <span className="font-mono text-[11px]">{cliProbe.installCmd}</span>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(cliProbe.installCmd)}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
              )}

              {cliProbe.error && <p className="font-medium text-destructive">{cliProbe.error}</p>}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={cliProbe.checking}
                    onClick={() => void runCliAction(editingProviderId, "check")}
                  >
                    Re-check
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={cliProbe.checking || cliProbe.installed === false}
                    onClick={() => void runCliAction(editingProviderId, "start_login")}
                  >
                    <Terminal className="h-3.5 w-3.5" /> Start Login
                  </Button>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={cliProbe.checking || !cliProbe.authenticated}
                  onClick={() => void runCliAction(editingProviderId, "verify")}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Verify &amp; Link
                </Button>
              </div>
              <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" /> A session is only linked after the server detects real CLI credentials.
              </p>
            </div>
          ) : (
            <p className="text-muted-foreground">CLI sign-in is not available for this provider.</p>
          )}
        </div>
      </Dialog>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-muted-foreground">Loading settings...</div>}>
      <SettingsContent />
    </Suspense>
  );
}
