"use client";

import React, { Suspense, useEffect, useState } from "react";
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
  Mail,
  Plus,
  Terminal,
  RefreshCw,
  Unlink,
  ExternalLink,
  ShieldCheck,
  Cpu,
} from "lucide-react";
import { useWorkspaceStore, type NotificationSettings } from "@/lib/store";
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
  Progress,
  Select,
  Switch,
} from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { formatCurrency, formatRelativeTime } from "@/lib/utils";
import type { TeamRole, AIProviderId, AIAuthMethod } from "@/lib/types";

type SettingsTab = "profile" | "security" | "billing" | "team" | "notifications" | "audit" | "reports";

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "profile", label: "Profile & 2FA", icon: User },
  { id: "security", label: "Security", icon: Shield },
  { id: "billing", label: "Billing", icon: CreditCard },
  { id: "team", label: "Team Members", icon: Users },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "audit", label: "Audit Log", icon: ScrollText },
  { id: "reports", label: "Reports", icon: FileBarChart2 },
];

function SettingsContent() {
  const searchParams = useSearchParams();
  const company = useWorkspaceStore((s) => s.company);
  const apiKeys = useWorkspaceStore((s) => s.apiKeys);
  const currentUser = useWorkspaceStore((s) => s.currentUser);
  const teamMembers = useWorkspaceStore((s) => s.teamMembers);
  const auditLog = useWorkspaceStore((s) => s.auditLog);
  const invoices = useWorkspaceStore((s) => s.invoices);
  const notificationSettings = useWorkspaceStore((s) => s.notificationSettings);
  const updateNotificationSetting = useWorkspaceStore((s) => s.updateNotificationSetting);
  const updateCompanyProfile = useWorkspaceStore((s) => s.updateCompanyProfile);
  const inviteTeamMember = useWorkspaceStore((s) => s.inviteTeamMember);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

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

  const [twoFactorOn, setTwoFactorOn] = useState(true);
  const [auditSearch, setAuditSearch] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("Approver");

  // AI Connection configuration modal state
  const [providerModalOpen, setProviderModalOpen] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState<AIProviderId | null>(null);
  const [selectedAuthMethod, setSelectedAuthMethod] = useState<AIAuthMethod>("api_key");
  const [modalApiKey, setModalApiKey] = useState("");
  const [modalEmail, setModalEmail] = useState("");
  const [modalPlan, setModalPlan] = useState("");
  const [cliAuthStep, setCliAuthStep] = useState<"idle" | "awaiting_code" | "verified">("idle");
  const [cliPasteCode, setCliPasteCode] = useState("");

  const activeEditingConnection = aiConnections.find((c) => c.providerId === editingProviderId);

  const openProviderModal = (providerId: AIProviderId) => {
    const conn = aiConnections.find((c) => c.providerId === providerId);
    if (!conn) return;
    setEditingProviderId(providerId);
    setSelectedAuthMethod(conn.authMethod);
    setModalApiKey(conn.apiKeyMasked ?? "");
    setModalEmail(conn.accountEmail ?? "founder@novacraft.ai");
    setModalPlan(conn.subscriptionPlan ?? (providerId === "anthropic" ? "Claude Max (Team)" : providerId === "openai" ? "ChatGPT Plus / Codex Pro" : "Google Cloud / Gemini Advanced"));
    setCliAuthStep(conn.cliSessionStatus === "connected" ? "verified" : "idle");
    setCliPasteCode("");
    setProviderModalOpen(true);
  };

  const saveProviderConfiguration = () => {
    if (!editingProviderId) return;
    if (selectedAuthMethod === "api_key") {
      const masked = modalApiKey.trim().length > 8 ? modalApiKey.slice(0, 7) + "..." + modalApiKey.slice(-4) : (modalApiKey.trim() || "sk-ant-...custom");
      updateAIProviderAuth(editingProviderId, "api_key", {
        apiKeyMasked: masked,
      });
      pushToast({
        title: `API Key updated for ${activeEditingConnection?.name ?? activeEditingConnection?.providerName ?? editingProviderId}`,
        description: "Encrypted and stored in company KMS vault.",
        variant: "success",
      });
    } else {
      updateAIProviderAuth(editingProviderId, "cli_oauth", {
        accountEmail: modalEmail.trim() || "founder@novacraft.ai",
        subscriptionPlan: modalPlan.trim() || "Pro Subscription",
      });
      pushToast({
        title: `CLI Session authenticated for ${activeEditingConnection?.name ?? activeEditingConnection?.providerName ?? editingProviderId}`,
        description: "Official CLI session active inside cloud sandbox (90-day validity).",
        variant: "success",
      });
    }
    setProviderModalOpen(false);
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
          Manage your profile, 2FA, BYOK API keys, plan & storage quota, team RBAC, notifications, audit log, and weekly executive reports.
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
                <Input id="prof-name" defaultValue={currentUser?.name || ""} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="prof-email">
                  Work Email
                </label>
                <Input id="prof-email" defaultValue={currentUser?.email || ""} disabled />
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
              <Button size="sm" onClick={() => updateCompanyProfile(companyNameDraft)}>
                Save Changes
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Two-Factor Authentication (2FA)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-border p-4">
                <div>
                  <p className="font-semibold">Authenticator App (TOTP)</p>
                  <p className="mt-0.5 text-muted-foreground">
                    Required for all Red-level production approvals, key rotations, and Emergency Off overrides.
                  </p>
                </div>
                <Switch
                  checked={twoFactorOn}
                  onCheckedChange={(v) => {
                    setTwoFactorOn(v);
                    pushToast({ title: v ? "2FA Enabled" : "2FA Disabled", variant: v ? "success" : "warning" });
                  }}
                  ariaLabel="Toggle two-factor authentication"
                />
              </div>
              <div className="rounded-xl bg-emerald-500/10 p-3.5 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>8 backup recovery codes generated and stored safely.</span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* SECURITY */}
      {tab === "security" && (
        <div className="space-y-5">
          {/* Real-Time Per-Provider Subscriptions, Token Quotas, Rate Limits & Login/Logout */}
          <ProviderSubscriptionsPanel />
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-primary" /> AI Provider Connections & Credentials
                </CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  Connect Anthropic Claude, OpenAI Codex, and Google Gemini using either your direct BYOK API keys or native CLI subscription sessions.
                </p>
              </div>
              <Badge variant="blue" className="hidden sm:inline-flex items-center gap-1">
                <ShieldCheck className="h-3 w-3 text-primary" /> Unmodified Sandbox CLI
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl border border-dashed border-primary/30 bg-primary/5 p-3 text-xs flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-primary shrink-0" />
                  <span className="text-muted-foreground">
                    <strong className="text-foreground">Sandbox Multi-Provider Engine:</strong> Run multiple AI providers simultaneously (e.g., Claude via CLI Login + Gemini via API Key). Agents can independently route to their dedicated credential source.
                  </span>
                </div>
                <Badge variant="green" className="text-[10px] shrink-0">Official CLIs</Badge>
              </div>

              <div className="space-y-3">
                {aiConnections.map((conn) => {
                  const isCli = conn.authMethod === "cli_oauth";
                  const isExpiring = conn.cliSessionStatus === "expiring_soon";
                  const isDisconnected = conn.cliSessionStatus === "disconnected";

                  return (
                    <div
                      key={conn.providerId}
                      className="flex flex-col gap-3 rounded-xl border border-border p-4 text-xs transition-colors hover:border-primary/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Cpu className="h-4 w-4 text-primary" />
                          <span className="font-bold text-sm text-foreground">{conn.providerName}</span>
                          <Badge variant={isCli ? "blue" : "outline"} className="font-mono text-[10px]">
                            {isCli ? "CLI OAuth Session" : "API Key (BYOK)"}
                          </Badge>
                          <Badge
                            variant={
                              isDisconnected ? "grey" : isExpiring ? "yellow" : "green"
                            }
                            className="capitalize text-[10px]"
                          >
                            {isDisconnected ? "Disconnected" : isExpiring ? "Expiring Soon" : "Connected"}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                          {isCli ? (
                            <>
                              <span>
                                Account: <strong className="text-foreground">{conn.subscriptionPlan}</strong> ({conn.accountEmail || "connected"})
                              </span>
                              <span>
                                CLI: <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-primary">{conn.cliCommand}</code>
                              </span>
                              {conn.sessionExpiresAt && (
                                <span className={isExpiring ? "font-semibold text-amber-600 dark:text-amber-400" : ""}>
                                  Session refresh due: {new Date(conn.sessionExpiresAt).toLocaleDateString()}
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <span>
                                Key Identifier: <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">{conn.apiKeyMasked || "sk-ant-...vault"}</code>
                              </span>
                              <span>Stored in private workspace KMS vault</span>
                            </>
                          )}
                          <span>Validated {formatRelativeTime(conn.lastValidatedAt || conn.connectedAt)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openProviderModal(conn.providerId)}
                        >
                          Switch Auth Method
                        </Button>

                        {isCli && !isDisconnected && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              refreshCLISession(conn.providerId);
                              pushToast({
                                title: `CLI Session Refreshed`,
                                description: `${conn.providerName} session extended for another 90 days inside sandbox.`,
                                variant: "success",
                              });
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh Session
                          </Button>
                        )}

                        {!isCli && !isDisconnected && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openProviderModal(conn.providerId)}
                          >
                            Rotate Key
                          </Button>
                        )}

                        {!isDisconnected ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => {
                              disconnectAIProvider(conn.providerId);
                              pushToast({
                                title: `${conn.providerName} Disconnected`,
                                description: `Agents using this provider will fall back to workspace defaults.`,
                                variant: "default",
                              });
                            }}
                          >
                            <Unlink className="h-3.5 w-3.5" />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="default"
                            onClick={() => openProviderModal(conn.providerId)}
                          >
                            Reconnect
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Active Sessions & Guardrail Policies</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-xl bg-muted/40 p-3">
                <div>
                  <p className="font-semibold">Chrome on Windows 11 · Current Session</p>
                  <p className="text-muted-foreground">2FA verified · IP 192.168.1.42 (San Francisco, US)</p>
                </div>
                <Badge variant="green">Active</Badge>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-muted/40 p-3">
                <div>
                  <p className="font-semibold">Discord Bot Gateway (NovaCraft HQ)</p>
                  <p className="text-muted-foreground">Scoped to #ceo-briefings, #approvals-gate, #engineering-ship</p>
                </div>
                <Badge variant="green">Verified</Badge>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-muted/40 p-3">
                <div>
                  <p className="font-semibold">Cloud Sandbox Daemon (Docker Runtime)</p>
                  <p className="text-muted-foreground">Runs official unmodified CLIs with isolated non-root token storage</p>
                </div>
                <Badge variant="green">Verified Sandbox</Badge>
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
            <CardTitle>Team Members & RBAC Roles ({teamMembers.length})</CardTitle>
            <Button size="sm" onClick={() => setInviteOpen(true)}>
              <Plus className="h-4 w-4" /> Invite Member
            </Button>
          </CardHeader>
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
        </Card>
      )}

      {/* NOTIFICATIONS */}
      {tab === "notifications" && (
        <Card>
          <CardHeader>
            <CardTitle>Notification Routing (Dashboard vs Discord vs Email)</CardTitle>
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
                    { key: "budgetWarnings", label: "80% Budget Warning & 100% Auto-Pause" },
                    { key: "weeklyReports", label: "Weekly Executive PDF Digest" },
                  ] as { key: keyof NotificationSettings; label: string }[]
                ).map((row) => (
                  <tr key={row.key}>
                    <td className="py-3.5 font-medium">{row.label}</td>
                    {(["dashboard", "discord", "email"] as const).map((ch) => (
                      <td key={ch} className="py-3.5 text-center">
                        <div className="inline-flex justify-center">
                          <Switch
                            checked={notificationSettings[row.key][ch]}
                            onCheckedChange={(v) => updateNotificationSetting(row.key, ch, v)}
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
            <CardTitle>Immutable Audit Log ({filteredAudit.length})</CardTitle>
            <Input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search actor, action, target..."
              className="w-64"
            />
          </CardHeader>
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
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">{formatRelativeTime(entry.timestamp)}</td>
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
        </Card>
      )}

      {/* WEEKLY REPORTS PREVIEW */}
      {tab === "reports" && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b border-border">
            <div>
              <CardTitle>Weekly Executive Report Preview (Nov 20 – Nov 27, 2026)</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">Delivered every Monday at 08:00 AM via Email & PDF</p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => pushToast({ title: "PDF Downloaded (mock)", variant: "success" })}>
                <Download className="h-3.5 w-3.5" /> Export PDF
              </Button>
              <Button size="sm" onClick={() => pushToast({ title: "Test Report Emailed to alex@novacraft.ai", variant: "success" })}>
                <Mail className="h-3.5 w-3.5" /> Send Test Email
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-6">
            <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-muted/20 p-6 space-y-5 text-xs">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">{PRODUCT_NAME} · Weekly Digest</p>
                  <h3 className="text-lg font-bold mt-0.5">{company.name} — Operations Summary</h3>
                </div>
                <Badge variant="green">Overall Health: Good</Badge>
              </div>

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-card border border-border p-3">
                  <p className="text-muted-foreground">PRs Merged</p>
                  <p className="mt-1 text-xl font-bold">27</p>
                </div>
                <div className="rounded-xl bg-card border border-border p-3">
                  <p className="text-muted-foreground">Weekly AI Spend</p>
                  <p className="mt-1 text-xl font-bold">$154.20</p>
                </div>
                <div className="rounded-xl bg-card border border-border p-3">
                  <p className="text-muted-foreground">Avg Brief Score</p>
                  <p className="mt-1 text-xl font-bold">87/100</p>
                </div>
              </div>

              <div className="space-y-2">
                <p className="font-bold">CEO Jarvis Highlights</p>
                <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                  <li>Engineering shipped Stripe idempotency ledger and workspace export worker ahead of sprint target.</li>
                  <li>QA experienced a checkout fixture timeout spike — Training TRN-201 projected to recover +14 pts.</li>
                  <li>100% of Red production actions were 2FA-verified with zero unauthorized merges.</li>
                </ul>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
                <a href="/api/reports/weekly?format=md" download>
                  <Button size="sm" variant="outline">
                    <Download className="h-3.5 w-3.5" /> Download Markdown (.md)
                  </Button>
                </a>
                <a href="/api/reports/weekly?format=json" download>
                  <Button size="sm">
                    <Download className="h-3.5 w-3.5" /> Download JSON (.json)
                  </Button>
                </a>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Invite Team Member Modal */}
      <Dialog open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite Team Member">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!inviteName.trim() || !inviteEmail.trim()) return;
            inviteTeamMember(inviteName.trim(), inviteEmail.trim(), inviteRole);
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
            <Button type="submit">Send Invite</Button>
          </div>
        </form>
      </Dialog>

      {/* AI Provider Auth Configuration Modal */}
      <Dialog
        open={providerModalOpen}
        onClose={() => setProviderModalOpen(false)}
        title={`Configure ${activeEditingConnection?.name ?? activeEditingConnection?.providerName ?? "AI Provider"}`}
        description="Choose whether agents running this model consume direct BYOK API tokens or your official CLI subscription session."
        className="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          {/* Method Selector Tabs */}
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-border p-1 bg-muted/30">
            <button
              type="button"
              onClick={() => setSelectedAuthMethod("api_key")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                selectedAuthMethod === "api_key"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" /> API Key (BYOK)
            </button>
            <button
              type="button"
              onClick={() => setSelectedAuthMethod("cli_oauth")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                selectedAuthMethod === "cli_oauth"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" /> CLI Subscription
            </button>
          </div>

          {selectedAuthMethod === "api_key" ? (
            <div className="space-y-3 rounded-xl border border-border p-3.5 bg-card">
              <div className="space-y-1">
                <label className="text-xs font-semibold" htmlFor="cfg-api-key">
                  Secret API Key
                </label>
                <Input
                  id="cfg-api-key"
                  type="password"
                  placeholder={
                    editingProviderId === "anthropic"
                      ? "sk-ant-api03-..."
                      : editingProviderId === "openai"
                      ? "sk-proj-..."
                      : "AIzaSy..."
                  }
                  value={modalApiKey}
                  onChange={(e) => setModalApiKey(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">
                  Your key is stored encrypted in your company KMS enclave and billed directly by {activeEditingConnection?.providerName}.
                </p>
              </div>

              <div className="rounded-lg bg-muted/40 p-2.5 text-[11px] text-muted-foreground flex items-center justify-between">
                <span>Direct Provider Billing:</span>
                <span className="font-semibold text-foreground">Zero platform markup</span>
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-xl border border-border p-3.5 bg-card">
              <div className="space-y-1">
                <label className="text-xs font-semibold">Associated Account Email</label>
                <Input
                  type="email"
                  placeholder="founder@company.com"
                  value={modalEmail}
                  onChange={(e) => setModalEmail(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold">Subscription Tier / Plan</label>
                <Input
                  placeholder="e.g. Claude Max (Team), ChatGPT Plus / Codex Pro"
                  value={modalPlan}
                  onChange={(e) => setModalPlan(e.target.value)}
                />
              </div>

              {/* Simulated CLI Terminal flow */}
              <div className="rounded-xl border border-border/80 bg-slate-950 p-3 font-mono text-[11px] text-slate-100 dark:bg-black space-y-2">
                <div className="flex items-center justify-between text-slate-400 border-b border-slate-800 pb-1.5 text-[10px]">
                  <span>sandbox:~$ {activeEditingConnection?.cliCommand || "cli auth"}</span>
                  <Badge variant="blue" className="text-[9px] py-0">Isolated Sandbox</Badge>
                </div>

                {cliAuthStep === "idle" && (
                  <div className="space-y-2 pt-1">
                    <p className="text-slate-300">
                      Click to initiate OAuth device authorization inside the cloud sandbox.
                    </p>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="w-full text-xs"
                      onClick={() => setCliAuthStep("awaiting_code")}
                    >
                      Launch Sandbox CLI Handshake
                    </Button>
                  </div>
                )}

                {cliAuthStep === "awaiting_code" && (
                  <div className="space-y-2 pt-1">
                    <p className="text-emerald-400">
                      Authentication session generated. Authorize in your browser:
                    </p>
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        pushToast({ title: "Mock auth portal opened in new tab", variant: "default" });
                      }}
                      className="flex items-center gap-1 text-sky-400 underline"
                    >
                      https://auth.{editingProviderId || "ai"}.com/cli/authorize <ExternalLink className="h-3 w-3" />
                    </a>
                    <div className="flex gap-2">
                      <Input
                        placeholder="Paste auth code or click verify..."
                        value={cliPasteCode}
                        onChange={(e) => setCliPasteCode(e.target.value)}
                        className="bg-slate-900 border-slate-700 text-xs text-white"
                      />
                      <Button
                        size="sm"
                        variant="success"
                        onClick={() => {
                          setCliAuthStep("verified");
                          pushToast({ title: "CLI Session verified successfully", variant: "success" });
                        }}
                      >
                        Verify
                      </Button>
                    </div>
                  </div>
                )}

                {cliAuthStep === "verified" && (
                  <div className="flex items-center justify-between text-emerald-400 py-1">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" /> CLI Session Verified (Valid 90 days)
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-slate-400 hover:text-white h-6 text-[10px]"
                      onClick={() => setCliAuthStep("awaiting_code")}
                    >
                      Re-verify
                    </Button>
                  </div>
                )}
              </div>

              <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Runs official unmodified CLI inside your private cloud sandbox.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setProviderModalOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveProviderConfiguration}>
              Save Connection
            </Button>
          </div>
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
