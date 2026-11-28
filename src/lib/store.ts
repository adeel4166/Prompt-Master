"use client";

import { create } from "zustand";
import { apiRequest } from "@/lib/api-client";
import type {
  ActivityItem,
  Agent,
  AgentBrief,
  AgentLevel,
  AgentMemoryItem,
  AgentStatus,
  AIAuthMethod,
  AIProviderConnection,
  AIProviderId,
  AlertItem,
  ApprovalItem,
  AuditLogEntry,
  Company,
  Connector,
  CredentialSource,
  Department,
  DiscordChannel,
  DiscordConnectionSummary,
  GitHubInstallationSummary,
  HealthStatus,
  HumanQuestion,
  Invoice,
  JarvisMessage,
  KanbanColumn,
  KanbanTask,
  KnowledgeDoc,
  ModelId,
  Project,
  SandboxRunSummary,
  TeamMember,
  TeamRole,
  ToastItem,
  TrainingRequest,
  UsageDay,
  WorkspaceSkillSummary,
} from "@/lib/types";

/**
 * Client-side workspace store.
 *
 * Every slice starts EMPTY and is filled exclusively from the authenticated `/api/*` routes
 * (`hydrateFromServer`). Nothing in here invents metrics: values the server does not report are
 * kept as `null` and rendered as "—" by the UI. Mutating actions call their API route, apply an
 * optimistic update where useful, and roll back + toast on failure.
 */

const makeId = (prefix: string) => {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Date.now().toString(36);
  return `${prefix}-${rand}`;
};

export interface NotificationSettings {
  approvals: { dashboard: boolean; discord: boolean; email: boolean };
  stuckAgents: { dashboard: boolean; discord: boolean; email: boolean };
  budgetWarnings: { dashboard: boolean; discord: boolean; email: boolean };
  weeklyReports: { dashboard: boolean; discord: boolean; email: boolean };
}

export type HydrationStatus = "idle" | "loading" | "ready" | "error";

/** Aggregate usage totals as reported by GET /api/usage (accurate, not truncated). */
export interface UsageTotals {
  days: number;
  totalTokens: number;
  cachedTokens: number;
  apiKeyTokens: number;
  apiKeyCostUsd: number;
  cliSubscriptionTokens: number;
  totalRuntimeMs: number;
}

interface WorkspaceStore {
  // Core domain data
  company: Company;
  departments: Department[];
  agents: Agent[];
  projects: Project[];
  kanbanTasks: KanbanTask[];
  approvals: ApprovalItem[];
  usageHistory: UsageDay[];
  /** false when /api/usage returned a truncated log window, so per-day charts are incomplete. */
  usageHistoryComplete: boolean;
  usageTotals: UsageTotals | null;
  trainingRequests: TrainingRequest[];
  knowledgeDocs: KnowledgeDoc[];
  connectors: Connector[];
  aiConnections: AIProviderConnection[];
  alerts: AlertItem[];
  activity: ActivityItem[];
  questions: HumanQuestion[];
  discordChannels: DiscordChannel[];
  teamMembers: TeamMember[];
  auditLog: AuditLogEntry[];
  invoices: Invoice[];
  sandboxRuns: SandboxRunSummary[];
  githubInstallation: GitHubInstallationSummary | null;
  discordConnection: DiscordConnectionSummary | null;
  skills: WorkspaceSkillSummary[];
  currentUser: { id: string; name: string; email: string; role: TeamRole; isSuperAdmin: boolean } | null;
  platformAnnouncement: string | null;

  // UI state (in-memory only, no localStorage)
  theme: "light" | "dark";
  searchOpen: boolean;
  jarvisOpen: boolean;
  jarvisMessages: JarvisMessage[];
  jarvisPending: boolean;
  toasts: ToastItem[];
  notificationSettings: NotificationSettings;

  // Hydration
  hydratedFromServer: boolean;
  hydrationStatus: HydrationStatus;
  hydrationError: string | null;
  hydrateFromServer: () => Promise<void>;
  refreshWorkspaceLive: () => Promise<void>;

  // UI Actions
  toggleTheme: () => void;
  setTheme: (theme: "light" | "dark") => void;
  setSearchOpen: (open: boolean) => void;
  setJarvisOpen: (open: boolean) => void;
  loadJarvisHistory: () => Promise<void>;
  sendJarvisMessage: (text: string) => Promise<void>;
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;

  // Company & Agent Controls
  setEmergencyPause: (paused: boolean) => Promise<void>;
  setAgentStatus: (agentId: string, status: AgentStatus) => Promise<void>;
  toggleDepartmentPause: (departmentId: string) => Promise<void>;
  updateAgentModel: (agentId: string, model: ModelId) => Promise<void>;
  updateAgentTokenLimit: (agentId: string, limit: number) => Promise<void>;
  updateDepartmentTokenLimit: (departmentId: string, limit: number) => Promise<void>;
  updateCompanyBudgets: (monthlyUsd: number, todayTokenLimit: number) => Promise<void>;
  /** Agent memory has no write API yet — these report that instead of faking success. */
  addAgentMemory: (agentId: string, key: string, value: string) => void;
  updateAgentMemory: (agentId: string, memoryId: string, value: string) => void;
  deleteAgentMemory: (agentId: string, memoryId: string) => void;
  rollbackAgentVersion: (agentId: string, version: string) => Promise<void>;
  triggerAgentTraining: (agentId: string) => Promise<void>;

  // Creation
  createDepartment: (input: { name: string; purpose: string; monthlyBudgetUsd: number; tokenLimit: number }) => Promise<string | null>;
  createAgent: (input: {
    name: string;
    role: string;
    departmentId: string;
    model: ModelId;
    level: AgentLevel;
    credentialSource?: CredentialSource;
    tokenLimit: number;
    tools: string[];
    brief: AgentBrief;
  }) => Promise<string | null>;

  // Approvals
  approveItem: (id: string, editedNotes?: string, totpCode?: string) => Promise<{ ok: boolean; error?: string }>;
  batchApproveItems: (ids: string[]) => Promise<void>;
  rejectItem: (id: string, reason: string) => Promise<void>;
  askApprovalQuestion: (id: string, question: string) => Promise<void>;

  // Projects / Kanban & Worker
  moveKanbanTask: (taskId: string, column: KanbanColumn) => Promise<void>;
  dispatchTaskToSandbox: (taskId: string) => Promise<boolean>;
  connectGitHubApp: (org: string, installationToken?: string) => Promise<boolean>;
  disconnectGitHubApp: () => Promise<void>;
  saveDiscordConnection: (input: {
    guildId: string;
    guildName: string;
    clientId?: string;
    botToken?: string;
    approvalsChannelId?: string;
    updatesChannelId?: string;
    jarvisChannelId?: string;
  }) => Promise<boolean>;
  disconnectDiscord: () => Promise<void>;
  runHrEvaluation: () => Promise<void>;

  // Training
  approveTraining: (trainingId: string) => Promise<void>;
  rollbackTraining: (trainingId: string) => Promise<void>;

  // Knowledge
  addKnowledgeDoc: (doc: { title: string; category: KnowledgeDoc["category"]; departmentId?: string; summary: string; content: string }) => Promise<boolean>;
  deleteKnowledgeDoc: (docId: string) => Promise<void>;
  updateKnowledgeDoc: (docId: string, title: string, content: string) => Promise<void>;

  // AI Credentials
  updateAIProviderAuth: (
    providerId: AIProviderId,
    authMethod: AIAuthMethod,
    data: { rawApiKey?: string; accountEmail?: string; subscriptionPlan?: string }
  ) => Promise<boolean>;
  refreshCLISession: (providerId: AIProviderId) => Promise<void>;
  disconnectAIProvider: (providerId: AIProviderId) => Promise<void>;
  updateAgentCredentialSource: (agentId: string, credentialSource: CredentialSource) => Promise<void>;

  // Alerts & Questions
  resolveAlert: (alertId: string) => Promise<void>;
  answerQuestion: (questionId: string, answer: string) => Promise<void>;

  // Settings
  updateCompanyProfile: (companyName: string) => Promise<void>;
  updateNotificationSetting: (
    key: keyof NotificationSettings,
    channel: "dashboard" | "discord" | "email",
    value: boolean
  ) => Promise<void>;
  inviteTeamMember: (name: string, email: string, role: TeamRole) => Promise<boolean>;
}

// ---------------------------------------------------------------------------
// Neutral initial state (shown only behind the app-shell loading gate)
// ---------------------------------------------------------------------------

const EMPTY_COMPANY: Company = {
  id: "",
  name: "",
  plan: "Free",
  monthlyBudgetUsd: 0,
  monthToDateUsd: 0,
  todayTokens: 0,
  todayTokenLimit: 0,
  storageUsedGb: 0,
  storageQuotaGb: 0,
  activeSandboxes: 0,
  maxSandboxes: 0,
  discordConnected: false,
  discordServer: "",
  githubOrg: "",
  emergencyPaused: false,
  template: "Startup",
};

const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  approvals: { dashboard: true, discord: false, email: false },
  stuckAgents: { dashboard: true, discord: false, email: false },
  budgetWarnings: { dashboard: true, discord: false, email: false },
  weeklyReports: { dashboard: true, discord: false, email: false },
};

// ---------------------------------------------------------------------------
// Server payload shapes
// ---------------------------------------------------------------------------

interface ServerAgent {
  id: string;
  departmentId: string;
  name: string;
  role: string;
  level: AgentLevel;
  status: AgentStatus;
  model: ModelId;
  credentialSource: CredentialSource;
  dailyTokenLimit: number;
  score: number;
  promptConfig5Layer?: {
    layer2Purpose?: string;
    layer3JobAndKpis?: { job?: string; kpis?: string[] };
    layer4Boundaries?: string[];
    layer5ToolsAndRuntime?: string[];
  } | null;
  memory?: AgentMemoryItem[] | null;
}

interface ServerDepartment {
  id: string;
  name: string;
  purpose: string;
  paused: boolean;
  dailyTokenLimit: number;
  monthlyBudgetUsd: number;
  roomColor: string;
}

interface ServerHrEvaluation {
  agentId: string;
  score: number;
  acceptedRate: number;
  reworkRate: number;
  verifiedClaimRate: number;
  needsTraining: boolean;
  recommendationsJson: string[];
  evaluatedAt: string;
}

interface ServerUsageLog {
  agentId: string;
  departmentId: string;
  authMethod: AIAuthMethod;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  runtimeMs: number;
  createdAt: string;
}

interface WorkspacePayload {
  currentUser?: { id: string; name: string; email: string; role: TeamRole; isSuperAdmin: boolean };
  platformAnnouncement?: string | null;
  workspace?: {
    id: string;
    name: string;
    plan: "Free" | "Pro" | "Team";
    companyPaused: boolean;
    monthlyBudgetUsd: number;
    dailyTokenLimit: number;
    storageUsedGb: number;
    storageQuotaGb: number;
    githubOrg: string;
    template: "Web Agency" | "App Studio" | "Startup";
  } | null;
  departments?: ServerDepartment[];
  agents?: ServerAgent[];
  approvals?: {
    id: string;
    agentId: string;
    departmentId: string;
    title: string;
    risk: "green" | "yellow" | "red";
    status: "pending" | "approved" | "rejected" | "questioned";
    payload: { what: string; why: string; benefit: string; riskDetail: string; cost: string; editedNotes?: string; rejectionReason?: string; ownerQuestion?: string; bundleGroup?: string };
    source: { evidence?: string[]; system?: ApprovalItem["source"]["system"]; reference?: string; href?: string };
    expiresAt: string;
    createdAt: string;
  }[];
  alerts?: {
    id: string;
    title: string;
    description: string;
    severity: AlertItem["severity"];
    category: AlertItem["category"];
    agentId?: string | null;
    resolved: boolean;
    createdAt?: string;
  }[];
  mcpConnectors?: {
    id: string;
    type: string;
    name: string;
    connected: boolean;
    checklistApproved: boolean;
    permissions: string[];
    lastSync: string;
  }[];
  projects?: {
    id: string;
    name: string;
    description: string;
    repo: string;
    branch: string;
    status: "active" | "blocked" | "completed";
    departmentIds: string[];
    qualityGates: Project["qualityGates"];
  }[];
  projectTasks?: KanbanTask[];
  githubInstallation?: GitHubInstallationSummary | null;
  sandboxSummary?: { activeSandboxes: number; maxSandboxes: number; runs: SandboxRunSummary[] };
  discordConnection?: DiscordConnectionSummary | null;
  questions?: HumanQuestion[];
  hrEvaluations?: ServerHrEvaluation[];
  trainingRequests?: TrainingRequest[];
  knowledgeDocs?: KnowledgeDoc[];
  invoices?: Invoice[];
  skills?: WorkspaceSkillSummary[];
  teamMembers?: TeamMember[];
  auditLog?: AuditLogEntry[];
  usageSummary?: { todayTokens?: number; monthlySpentUsd?: number };
}

interface UsagePayload {
  days: number;
  totals: Omit<UsageTotals, "days">;
  logs: ServerUsageLog[];
}

const USAGE_WINDOW_DAYS = 30;
/** GET /api/usage returns at most this many raw log rows. */
const USAGE_LOG_PAGE_LIMIT = 100;

// ---------------------------------------------------------------------------
// Mapping helpers (pure; derive only from server data)
// ---------------------------------------------------------------------------

const AVATAR_PALETTE = ["bg-indigo-600", "bg-emerald-600", "bg-violet-600", "bg-blue-600", "bg-teal-600", "bg-amber-600", "bg-rose-600", "bg-cyan-600"];

function stableIndex(id: string, modulo: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % modulo;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const init = ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
  return init || "AI";
}

interface UsageAggregate {
  tokens: number;
  costUsd: number;
  cachedTokens: number;
  inputTokens: number;
  runtimeMs: number;
}

function emptyAgg(): UsageAggregate {
  return { tokens: 0, costUsd: 0, cachedTokens: 0, inputTokens: 0, runtimeMs: 0 };
}

function addLog(agg: UsageAggregate, l: ServerUsageLog) {
  agg.tokens += l.inputTokens + l.outputTokens;
  agg.costUsd += l.costUsd;
  agg.cachedTokens += l.cachedTokens;
  agg.inputTokens += l.inputTokens;
  agg.runtimeMs += l.runtimeMs;
}

interface UsageDerived {
  history: UsageDay[];
  historyComplete: boolean;
  /** Per-agent / per-department aggregates for today; null when the log window doesn't cover today. */
  todayByAgent: Map<string, UsageAggregate> | null;
  todayByDept: Map<string, UsageAggregate> | null;
  /** Per-department month-to-date aggregates; null when the log window is truncated. */
  monthByDept: Map<string, UsageAggregate> | null;
}

function deriveUsage(payload: UsagePayload | undefined): UsageDerived {
  if (!payload) {
    return { history: [], historyComplete: false, todayByAgent: null, todayByDept: null, monthByDept: null };
  }
  const logs = payload.logs ?? [];
  const truncated = logs.length >= USAGE_LOG_PAGE_LIMIT;
  const windowStart = Date.now() - payload.days * 86_400_000;
  const oldest = logs.reduce((min, l) => Math.min(min, new Date(l.createdAt).getTime()), Number.POSITIVE_INFINITY);
  const coveredSince = truncated ? oldest : windowStart;
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayCovered = coveredSince <= startOfDay.getTime();

  const byDay = new Map<string, UsageDay>();
  const todayByAgent = new Map<string, UsageAggregate>();
  const todayByDept = new Map<string, UsageAggregate>();
  const monthByDept = new Map<string, UsageAggregate>();

  for (const l of logs) {
    const ts = new Date(l.createdAt);
    if (Number.isNaN(ts.getTime())) continue;
    const day = ts.toISOString().slice(0, 10);
    const tok = l.inputTokens + l.outputTokens;
    const entry =
      byDay.get(day) ??
      ({ date: day, tokens: 0, costUsd: 0, byDepartment: {}, byModel: {} as UsageDay["byModel"], byAuthMethod: { api_key: 0, cli_oauth: 0 } } as UsageDay);
    entry.tokens += tok;
    entry.costUsd += l.costUsd;
    entry.byDepartment[l.departmentId] = (entry.byDepartment[l.departmentId] ?? 0) + tok;
    const m = l.model as ModelId;
    entry.byModel[m] = (entry.byModel[m] ?? 0) + tok;
    if (entry.byAuthMethod) entry.byAuthMethod[l.authMethod] += tok;
    byDay.set(day, entry);

    const dAgg = monthByDept.get(l.departmentId) ?? emptyAgg();
    addLog(dAgg, l);
    monthByDept.set(l.departmentId, dAgg);

    if (ts.getTime() >= startOfDay.getTime()) {
      const a = todayByAgent.get(l.agentId) ?? emptyAgg();
      addLog(a, l);
      todayByAgent.set(l.agentId, a);
      const d = todayByDept.get(l.departmentId) ?? emptyAgg();
      addLog(d, l);
      todayByDept.set(l.departmentId, d);
    }
  }

  const history = Array.from(byDay.values())
    .filter((d) => !truncated || new Date(`${d.date}T23:59:59Z`).getTime() >= coveredSince)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ ...d, costUsd: Number(d.costUsd.toFixed(4)) }));

  return {
    history,
    historyComplete: !truncated,
    todayByAgent: todayCovered ? todayByAgent : null,
    todayByDept: todayCovered ? todayByDept : null,
    monthByDept: truncated ? null : monthByDept,
  };
}

function mapAgents(
  rows: ServerAgent[],
  ctx: {
    tasks: KanbanTask[];
    hr: ServerHrEvaluation[];
    training: TrainingRequest[];
    todayByAgent: Map<string, UsageAggregate> | null;
  }
): Agent[] {
  const latestHr = new Map<string, ServerHrEvaluation>();
  for (const ev of ctx.hr) {
    const prev = latestHr.get(ev.agentId);
    if (!prev || new Date(ev.evaluatedAt).getTime() > new Date(prev.evaluatedAt).getTime()) latestHr.set(ev.agentId, ev);
  }
  const deskByDept = new Map<string, number>();

  return rows.map((live) => {
    const cfg = live.promptConfig5Layer ?? {};
    const hr = latestHr.get(live.id);
    const agentTasks = ctx.tasks.filter((t) => t.assigneeAgentId === live.id);
    const activeTask = agentTasks.find((t) => t.column === "in_progress") ?? agentTasks.find((t) => t.column === "in_review");
    const usage = ctx.todayByAgent ? ctx.todayByAgent.get(live.id) ?? emptyAgg() : null;
    const desk = deskByDept.get(live.departmentId) ?? 0;
    deskByDept.set(live.departmentId, desk + 1);
    const pendingTraining = ctx.training.some((t) => t.agentId === live.id && t.status === "pending");

    return {
      id: live.id,
      name: live.name,
      role: live.role,
      avatarInitials: initialsOf(live.name),
      avatarColor: AVATAR_PALETTE[stableIndex(live.id, AVATAR_PALETTE.length)],
      departmentId: live.departmentId,
      status: live.status,
      model: live.model,
      level: live.level,
      credentialSource: live.credentialSource,
      score: live.score,
      tokensUsed: usage ? usage.tokens : null,
      tokenLimit: live.dailyTokenLimit,
      costTodayUsd: usage ? Number(usage.costUsd.toFixed(4)) : null,
      runtimeHours: usage ? Number((usage.runtimeMs / 3_600_000).toFixed(2)) : null,
      tasksCompleted: agentTasks.filter((t) => t.column === "done").length,
      cacheHitRate: usage && usage.inputTokens > 0 ? Math.round((usage.cachedTokens / usage.inputTokens) * 100) : null,
      currentTask: activeTask?.title ?? "",
      currentProjectId: activeTask?.projectId,
      needsTraining: hr?.needsTraining ?? pendingTraining,
      hrSummary: hr
        ? `Last evaluated ${new Date(hr.evaluatedAt).toLocaleDateString()}: ${Math.round(hr.acceptedRate * 100)}% accepted, ${Math.round(hr.reworkRate * 100)}% rework, ${Math.round(hr.verifiedClaimRate * 100)}% verified claims.`
        : "",
      hrRecommendations: hr?.recommendationsJson ?? [],
      brief: {
        purpose: cfg.layer2Purpose ?? "",
        job: cfg.layer3JobAndKpis?.job ?? "",
        kpis: cfg.layer3JobAndKpis?.kpis ?? [],
        boundaries: cfg.layer4Boundaries ?? [],
      },
      tools: cfg.layer5ToolsAndRuntime ?? [],
      memory: live.memory ?? [],
      versions: [],
      firewall: null,
      history: [],
      replayTimeline: [],
      deskSlot: desk,
    };
  });
}

function mapDepartments(
  rows: ServerDepartment[],
  agents: Agent[],
  usage: { today: Map<string, UsageAggregate> | null; month: Map<string, UsageAggregate> | null }
): Department[] {
  return rows.map((live) => {
    const deptAgents = agents.filter((a) => a.departmentId === live.id);
    const lead = deptAgents.find((a) => a.level === "Lead") ?? deptAgents[0];
    const health: HealthStatus = deptAgents.some((a) => a.status === "stuck")
      ? "red"
      : live.paused || deptAgents.some((a) => a.needsTraining)
      ? "yellow"
      : "green";
    return {
      id: live.id,
      name: live.name,
      purpose: live.purpose,
      health,
      monthlyBudgetUsd: live.monthlyBudgetUsd,
      spentUsd: usage.month ? Number((usage.month.get(live.id)?.costUsd ?? 0).toFixed(2)) : null,
      tokenLimit: live.dailyTokenLimit,
      tokensUsed: usage.today ? usage.today.get(live.id)?.tokens ?? 0 : null,
      leadAgentId: lead?.id ?? "",
      roomColor: live.roomColor || "indigo",
      paused: live.paused,
      performanceHistory: [],
    };
  });
}

function connectorCategory(slug: string): Connector["category"] {
  if (slug === "discord" || slug === "slack") return "Chat";
  if (slug === "linear" || slug === "jira") return "Planning";
  if (slug === "figma") return "Design";
  if (slug === "mysql_readonly" || slug === "postgres_readonly" || slug === "custom_mcp") return "Data";
  return "Code";
}

function activityTypeFor(action: string): ActivityItem["type"] {
  const a = action.toUpperCase();
  if (a.includes("APPROV")) return "approval";
  if (a.includes("TRAIN") || a.includes("HR_")) return "training";
  if (a.includes("BUDGET") || a.includes("WORKSPACE_UPDATED") || a.includes("BILLING")) return "budget";
  if (a.includes("QUESTION")) return "question";
  if (a.includes("PR") || a.includes("MERGE") || a.includes("TASK")) return "pr";
  if (a.includes("DEPLOY")) return "deploy";
  return "agent_state";
}

function activityFromAudit(entries: AuditLogEntry[]): ActivityItem[] {
  return entries.map((e) => ({
    id: `act-${e.id}`,
    type: activityTypeFor(e.action),
    actor: e.actor,
    message: `${e.action.replace(/_/g, " ").toLowerCase()} — ${e.target}`,
    timestamp: e.timestamp,
    severity: /REJECT|EMERGENCY|DELETE|FAIL/i.test(e.action) ? "warn" : "normal",
  }));
}

function computeProjectProgress(projectId: string, tasks: KanbanTask[]): number | null {
  const pt = tasks.filter((t) => t.projectId === projectId);
  if (pt.length === 0) return null;
  return Math.round((pt.filter((t) => t.column === "done").length / pt.length) * 100);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => {
  const actorName = () => get().currentUser?.name ?? "You";

  const pushActivity = (item: Omit<ActivityItem, "id" | "timestamp" | "actor">) => {
    const entry: ActivityItem = { ...item, actor: actorName(), id: makeId("act"), timestamp: new Date().toISOString() };
    set((s) => ({ activity: [entry, ...s.activity] }));
  };

  const fail = (title: string, error?: string) =>
    get().pushToast({ title, description: error || "The server rejected the request.", variant: "destructive" });

  /**
   * Applies `optimistic` state, calls the API, and restores `rollback` (the previous slice values)
   * if the request fails. Returns the API result.
   */
  async function optimistic<T>(
    rollback: Partial<WorkspaceStore>,
    apply: (s: WorkspaceStore) => Partial<WorkspaceStore>,
    url: string,
    options: { method: "POST" | "PATCH" | "DELETE"; body?: unknown },
    errorTitle: string
  ) {
    set((s) => apply(s));
    const res = await apiRequest<T>(url, options);
    if (!res.ok) {
      set(rollback);
      fail(errorTitle, res.error);
    }
    return res;
  }

  return {
    company: EMPTY_COMPANY,
    departments: [],
    agents: [],
    projects: [],
    kanbanTasks: [],
    approvals: [],
    usageHistory: [],
    usageHistoryComplete: false,
    usageTotals: null,
    trainingRequests: [],
    knowledgeDocs: [],
    connectors: [],
    aiConnections: [],
    alerts: [],
    activity: [],
    questions: [],
    discordChannels: [],
    teamMembers: [],
    auditLog: [],
    invoices: [],
    sandboxRuns: [],
    githubInstallation: null,
    discordConnection: null,
    skills: [],
    currentUser: null,
    platformAnnouncement: null,
    theme: "light",
    searchOpen: false,
    jarvisOpen: false,
    jarvisMessages: [],
    jarvisPending: false,
    toasts: [],
    notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,

    hydratedFromServer: false,
    hydrationStatus: "idle",
    hydrationError: null,

    hydrateFromServer: async () => {
      const st = get().hydrationStatus;
      if (st === "loading" || st === "ready") return;
      set({ hydrationStatus: "loading", hydrationError: null });

      const [wsRes, provRes, auditRes, usageRes, settingsRes] = await Promise.all([
        apiRequest<WorkspacePayload>("/api/workspace"),
        apiRequest<{ providers: AIProviderConnection[] }>("/api/providers"),
        apiRequest<{ auditLog: AuditLogEntry[] }>("/api/audit-logs"),
        apiRequest<UsagePayload>(`/api/usage?days=${USAGE_WINDOW_DAYS}`),
        apiRequest<{ notificationSettings: NotificationSettings }>("/api/settings"),
      ]);

      if (!wsRes.ok || !wsRes.data) {
        if (wsRes.status === 401 && typeof window !== "undefined") {
          window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
        }
        set({ hydrationStatus: "error", hydrationError: wsRes.error ?? "Could not load workspace." });
        // Data from an earlier successful load stays on screen; tell the user it may be stale.
        if (get().hydratedFromServer) fail("Workspace refresh failed", wsRes.error);
        return;
      }

      const data = wsRes.data;
      const ws = data.workspace ?? null;
      const tasks = data.projectTasks ?? [];
      const training = data.trainingRequests ?? [];
      const usage = deriveUsage(usageRes.ok ? usageRes.data : undefined);
      const agents = mapAgents(data.agents ?? [], {
        tasks,
        hr: data.hrEvaluations ?? [],
        training,
        todayByAgent: usage.todayByAgent,
      });
      const departments = mapDepartments(data.departments ?? [], agents, { today: usage.todayByDept, month: usage.monthByDept });
      const auditLog = auditRes.ok ? auditRes.data?.auditLog ?? [] : data.auditLog ?? [];

      const company: Company = ws
        ? {
            id: ws.id,
            name: ws.name,
            plan: ws.plan,
            emergencyPaused: ws.companyPaused,
            monthlyBudgetUsd: ws.monthlyBudgetUsd,
            monthToDateUsd: data.usageSummary?.monthlySpentUsd ?? 0,
            todayTokens: data.usageSummary?.todayTokens ?? 0,
            todayTokenLimit: ws.dailyTokenLimit,
            storageUsedGb: ws.storageUsedGb,
            storageQuotaGb: ws.storageQuotaGb,
            activeSandboxes: data.sandboxSummary?.activeSandboxes ?? 0,
            maxSandboxes: data.sandboxSummary?.maxSandboxes ?? 0,
            githubOrg: ws.githubOrg || "",
            discordConnected: Boolean(data.discordConnection?.connected),
            discordServer: data.discordConnection?.guildName ?? "",
            template: ws.template,
          }
        : EMPTY_COMPANY;

      set({
        hydratedFromServer: true,
        hydrationStatus: "ready",
        hydrationError: null,
        currentUser: data.currentUser ?? null,
        platformAnnouncement: data.platformAnnouncement ?? null,
        company,
        departments,
        agents,
        projects: (data.projects ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          departmentIds: p.departmentIds,
          status: p.status,
          repo: p.repo,
          branch: p.branch,
          progress: computeProjectProgress(p.id, tasks),
          qualityGates: p.qualityGates,
          pullRequests: [],
        })),
        kanbanTasks: tasks,
        approvals: (data.approvals ?? []).map((ap) => ({
          id: ap.id,
          title: ap.title,
          agentId: ap.agentId,
          departmentId: ap.departmentId,
          risk: ap.risk,
          status: ap.status,
          what: ap.payload.what,
          why: ap.payload.why,
          benefit: ap.payload.benefit,
          riskDetail: ap.payload.riskDetail,
          costEstimate: ap.payload.cost,
          source: {
            system: ap.source.system ?? "GitHub PR",
            reference: ap.source.reference ?? ap.id,
            href: ap.source.href,
          },
          evidence: ap.source.evidence ?? [],
          createdAt: ap.createdAt,
          expiresAt: ap.expiresAt,
          bundleGroup: ap.payload.bundleGroup,
          editedNotes: ap.payload.editedNotes,
          rejectionReason: ap.payload.rejectionReason,
          ownerQuestion: ap.payload.ownerQuestion,
        })),
        alerts: (data.alerts ?? []).map((al) => ({
          id: al.id,
          title: al.title,
          description: al.description,
          severity: al.severity,
          category: al.category,
          agentId: al.agentId ?? undefined,
          createdAt: al.createdAt ?? "",
          resolved: al.resolved,
        })),
        connectors: (data.mcpConnectors ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          category: connectorCategory(c.type),
          connected: c.connected,
          accountLabel: c.type === "github" && data.githubInstallation ? data.githubInstallation.org : "",
          lastSync: c.lastSync,
          permissions: c.permissions,
          checklistApproved: c.checklistApproved,
          description: "",
        })),
        githubInstallation: data.githubInstallation ?? null,
        discordConnection: data.discordConnection ?? null,
        sandboxRuns: data.sandboxSummary?.runs ?? [],
        questions: data.questions ?? [],
        trainingRequests: training,
        knowledgeDocs: data.knowledgeDocs ?? [],
        invoices: data.invoices ?? [],
        teamMembers: data.teamMembers ?? [],
        skills: data.skills ?? [],
        aiConnections: provRes.ok ? provRes.data?.providers ?? [] : [],
        auditLog,
        activity: activityFromAudit(auditLog),
        usageHistory: usage.history,
        usageHistoryComplete: usage.historyComplete,
        ...(settingsRes.ok && settingsRes.data?.notificationSettings
          ? { notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS, ...settingsRes.data.notificationSettings } }
          : {}),
        usageTotals: usageRes.ok && usageRes.data ? { days: usageRes.data.days, ...usageRes.data.totals } : null,
      });
    },

    refreshWorkspaceLive: async () => {
      // Keep current data on screen while re-fetching (no loading gate flash).
      set({ hydrationStatus: "idle" });
      await get().hydrateFromServer();
    },

    toggleTheme: () => set((s) => ({ theme: s.theme === "light" ? "dark" : "light" })),
    setTheme: (theme) => set({ theme }),
    setSearchOpen: (searchOpen) => set({ searchOpen }),
    setJarvisOpen: (jarvisOpen) => set({ jarvisOpen }),
    loadJarvisHistory: async () => {
      // The conversation lives on the server (per user), so it survives reloads and re-logins.
      const res = await apiRequest<{ messages: { id: string; sender: "user" | "jarvis"; text: string; timestamp: string; actionLink?: { label: string; href: string } }[] }>(
        "/api/jarvis/history"
      );
      if (res.ok && res.data?.messages && !get().jarvisPending) {
        set({
          jarvisMessages: res.data.messages.map((m) => ({ id: m.id, sender: m.sender, text: m.text, timestamp: m.timestamp, actionLink: m.actionLink })),
        });
      }
    },

    pushToast: (toast) => {
      const id = makeId("toast");
      set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
      setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 4200);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    sendJarvisMessage: async (text) => {
      const trimmed = text.trim();
      if (!trimmed || get().jarvisPending) return;
      const history = get()
        .jarvisMessages.slice(-20)
        .map((m) => ({ role: m.sender === "user" ? ("user" as const) : ("assistant" as const), content: m.text }));
      const userMsg: JarvisMessage = { id: makeId("jm"), sender: "user", text: trimmed, timestamp: new Date().toISOString() };
      set((s) => ({ jarvisMessages: [...s.jarvisMessages, userMsg], jarvisPending: true }));

      const res = await apiRequest<{ reply: string; actionLink?: { label: string; href: string } }>("/api/jarvis/chat", {
        method: "POST",
        body: { message: trimmed, history },
      });
      set({ jarvisPending: false });
      if (res.ok && res.data?.reply) {
        const replyMsg: JarvisMessage = {
          id: makeId("jm"),
          sender: "jarvis",
          text: res.data.reply,
          actionLink: res.data.actionLink,
          timestamp: new Date().toISOString(),
        };
        set((s) => ({ jarvisMessages: [...s.jarvisMessages, replyMsg] }));
        return;
      }
      fail("Jarvis is unavailable", res.error ?? "No reply was returned.");
    },

    setEmergencyPause: async (paused) => {
      const prev = { company: get().company, departments: get().departments, agents: get().agents };
      const res = await optimistic(
        prev,
        (s) => ({
          company: { ...s.company, emergencyPaused: paused },
          departments: s.departments.map((d) => ({ ...d, paused })),
          agents: paused ? s.agents.map((a) => ({ ...a, status: "stopped" as AgentStatus })) : s.agents,
        }),
        "/api/control/emergency",
        { method: "POST", body: { paused } },
        paused ? "Emergency stop failed" : "Resume failed"
      );
      if (!res.ok) return;
      pushActivity({
        type: "agent_state",
        message: paused ? "activated EMERGENCY OFF — all departments and agents halted" : "resumed company operations",
        severity: paused ? "danger" : "success",
      });
      get().pushToast({
        title: paused ? "Emergency Off Activated" : "Operations Resumed",
        description: paused ? "All AI agents and sandbox workers have been halted." : "Agent statuses refreshed from the server.",
        variant: paused ? "destructive" : "success",
      });
      // Server decides which agents resume; re-read authoritative state.
      void get().refreshWorkspaceLive();
    },

    setAgentStatus: async (agentId, status) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const res = await optimistic(
        { agents: get().agents },
        (s) => ({ agents: s.agents.map((a) => (a.id === agentId ? { ...a, status } : a)) }),
        `/api/control/agents/${agentId}`,
        { method: "PATCH", body: { status } },
        `Could not update ${target.name}`
      );
      if (!res.ok) return;
      pushActivity({
        type: "agent_state",
        message: `set ${target.name} (${target.role}) to ${status.toUpperCase()}`,
        agentId,
        departmentId: target.departmentId,
        severity: status === "stopped" ? "warn" : status === "working" ? "success" : "normal",
      });
      get().pushToast({ title: `${target.name} is now ${status}`, variant: status === "working" ? "success" : "default" });
    },

    toggleDepartmentPause: async (departmentId) => {
      const dept = get().departments.find((d) => d.id === departmentId);
      if (!dept) return;
      const nextPaused = !dept.paused;
      const res = await optimistic(
        { departments: get().departments, agents: get().agents },
        (s) => ({
          departments: s.departments.map((d) => (d.id === departmentId ? { ...d, paused: nextPaused } : d)),
          agents: s.agents.map((a) =>
            a.departmentId === departmentId ? { ...a, status: (nextPaused ? "stopped" : "working") as AgentStatus } : a
          ),
        }),
        `/api/departments/${departmentId}`,
        { method: "PATCH", body: { paused: nextPaused } },
        `Could not ${nextPaused ? "pause" : "resume"} ${dept.name}`
      );
      if (!res.ok) return;
      pushActivity({
        type: "agent_state",
        message: `${nextPaused ? "paused" : "resumed"} the ${dept.name} department`,
        departmentId,
        severity: nextPaused ? "warn" : "success",
      });
      get().pushToast({
        title: `${dept.name} ${nextPaused ? "Paused" : "Resumed"}`,
        description: nextPaused ? "All department agents are stopped." : "Department agents are back online.",
        variant: nextPaused ? "warning" : "success",
      });
    },

    updateAgentModel: async (agentId, model) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const res = await optimistic(
        { agents: get().agents },
        (s) => ({ agents: s.agents.map((a) => (a.id === agentId ? { ...a, model } : a)) }),
        `/api/agents/${agentId}`,
        { method: "PATCH", body: { model } },
        "Model update failed"
      );
      if (!res.ok) return;
      pushActivity({ type: "agent_state", message: `switched ${target.name}'s model to ${model}`, agentId, departmentId: target.departmentId });
      get().pushToast({ title: "Model Updated", description: `${target.name} now runs on ${model}.`, variant: "success" });
    },

    updateAgentTokenLimit: async (agentId, limit) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const res = await optimistic(
        { agents: get().agents },
        (s) => ({ agents: s.agents.map((a) => (a.id === agentId ? { ...a, tokenLimit: limit } : a)) }),
        `/api/agents/${agentId}`,
        { method: "PATCH", body: { tokenLimit: limit } },
        "Token limit update failed"
      );
      if (!res.ok) return;
      pushActivity({
        type: "budget",
        message: `set ${target.name}'s daily token limit to ${(limit / 1000).toFixed(0)}K`,
        agentId,
        departmentId: target.departmentId,
      });
      get().pushToast({ title: "Token Limit Updated", description: `${target.name} cap set to ${(limit / 1000).toFixed(0)}K tokens/day.`, variant: "success" });
    },

    updateDepartmentTokenLimit: async (departmentId, limit) => {
      const dept = get().departments.find((d) => d.id === departmentId);
      if (!dept) return;
      const res = await optimistic(
        { departments: get().departments },
        (s) => ({ departments: s.departments.map((d) => (d.id === departmentId ? { ...d, tokenLimit: limit } : d)) }),
        `/api/departments/${departmentId}`,
        { method: "PATCH", body: { tokenLimit: limit } },
        "Department cap update failed"
      );
      if (!res.ok) return;
      pushActivity({ type: "budget", message: `updated ${dept.name} daily token ceiling to ${(limit / 1_000_000).toFixed(2)}M`, departmentId });
      get().pushToast({ title: "Department Cap Updated", variant: "success" });
    },

    updateCompanyBudgets: async (monthlyUsd, todayTokenLimit) => {
      const res = await optimistic(
        { company: get().company },
        (s) => ({ company: { ...s.company, monthlyBudgetUsd: monthlyUsd, todayTokenLimit } }),
        "/api/workspace",
        { method: "PATCH", body: { monthlyBudgetUsd: monthlyUsd, todayTokenLimit } },
        "Budget update failed"
      );
      if (!res.ok) return;
      pushActivity({
        type: "budget",
        message: `updated company budget to $${monthlyUsd}/mo and ${(todayTokenLimit / 1_000_000).toFixed(2)}M tokens/day`,
      });
      get().pushToast({ title: "Company Budget Saved", variant: "success" });
    },

    addAgentMemory: () => {
      fail("Agent memory is read-only", "Editing agent memory is not supported by the server yet.");
    },
    updateAgentMemory: () => {
      fail("Agent memory is read-only", "Editing agent memory is not supported by the server yet.");
    },
    deleteAgentMemory: () => {
      fail("Agent memory is read-only", "Editing agent memory is not supported by the server yet.");
    },

    rollbackAgentVersion: async (agentId, version) => {
      const target = get().agents.find((a) => a.id === agentId);
      const res = await apiRequest("/api/training", { method: "POST", body: { action: "rollback", agentId, version } });
      if (!res.ok) return fail("Rollback failed", res.error);
      pushActivity({ type: "training", message: `rolled back ${target?.name ?? agentId} to ${version}`, agentId, severity: "warn" });
      get().pushToast({ title: `Rolled back to ${version}`, variant: "warning" });
      await get().refreshWorkspaceLive();
    },

    triggerAgentTraining: async (agentId) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const existing = get().trainingRequests.find((t) => t.agentId === agentId && t.status === "pending");
      if (existing) {
        get().pushToast({ title: "Training Already Queued", description: `${existing.id} is waiting in the Training tab.` });
        return;
      }
      const res = await apiRequest("/api/training", { method: "POST", body: { action: "queue", agentId } });
      if (!res.ok) return fail("Training request failed", res.error);
      await get().refreshWorkspaceLive();
      const queued = get().trainingRequests.find((t) => t.agentId === agentId && t.status === "pending");
      pushActivity({ type: "training", message: `ran an HR evaluation for ${target.name}`, agentId, departmentId: target.departmentId });
      get().pushToast({
        title: queued ? "Training Proposal Created" : "Evaluation Complete",
        description: queued ? `${queued.id} added to the Training queue.` : `${target.name} did not need a training proposal.`,
        variant: "success",
      });
    },

    createDepartment: async ({ name, purpose, monthlyBudgetUsd, tokenLimit }) => {
      const res = await apiRequest<{ department: ServerDepartment }>("/api/departments", {
        method: "POST",
        body: { name, purpose, monthlyBudgetUsd, tokenLimit },
      });
      if (!res.ok || !res.data?.department) {
        fail("Department not created", res.error);
        return null;
      }
      const [dept] = mapDepartments([res.data.department], [], { today: new Map(), month: new Map() });
      set((s) => ({ departments: [...s.departments, dept] }));
      pushActivity({ type: "agent_state", message: `created department "${name}"`, departmentId: dept.id, severity: "success" });
      get().pushToast({ title: "Department Created", description: `${name} is now on the Office floor plan.`, variant: "success" });
      return dept.id;
    },

    createAgent: async (input) => {
      const res = await apiRequest<{ agent: ServerAgent }>("/api/agents", { method: "POST", body: input });
      if (!res.ok || !res.data?.agent) {
        fail("Agent not created", res.error);
        return null;
      }
      const [agent] = mapAgents([res.data.agent], { tasks: [], hr: [], training: [], todayByAgent: new Map() });
      const deskSlot = get().agents.filter((a) => a.departmentId === agent.departmentId).length;
      set((s) => ({ agents: [...s.agents, { ...agent, deskSlot }] }));
      pushActivity({
        type: "agent_state",
        message: `hired ${input.name} (${input.role}) into ${get().departments.find((d) => d.id === input.departmentId)?.name ?? "department"}`,
        agentId: agent.id,
        departmentId: input.departmentId,
        severity: "success",
      });
      get().pushToast({ title: `${input.name} Hired`, description: "Desk assigned on Office floor plan.", variant: "success" });
      return agent.id;
    },

    approveItem: async (id, editedNotes, totpCode) => {
      const item = get().approvals.find((a) => a.id === id);
      if (!item) return { ok: false, error: "Approval not found" };

      const res = await apiRequest<{
        mergeResult?: { merged: boolean; repoFullName: string; prNumber: number; liveGitHubMerge: boolean } | null;
      }>(`/api/approvals/${id}`, { method: "POST", body: { action: "approve", editedNotes, totpCode } });

      if (!res.ok) {
        fail(`Approval Blocked (${item.id})`, res.error);
        return { ok: false, error: res.error };
      }

      set((s) => ({
        approvals: s.approvals.map((a) => (a.id === id ? { ...a, status: "approved", editedNotes: editedNotes ?? a.editedNotes } : a)),
      }));
      const merged = res.data?.mergeResult?.merged ? res.data.mergeResult : null;
      pushActivity({
        type: "approval",
        message: merged
          ? `approved ${item.id} & merged PR #${merged.prNumber} on ${merged.repoFullName}`
          : `approved ${item.id}: ${item.title}${editedNotes ? " (with edits)" : ""}`,
        departmentId: item.departmentId,
        agentId: item.agentId,
        severity: "success",
      });
      get().pushToast({
        title: merged ? `Approved & Merged PR #${merged.prNumber}` : `Approved ${item.id}`,
        description: item.title,
        variant: "success",
      });
      if (merged) void get().refreshWorkspaceLive();
      return { ok: true };
    },

    batchApproveItems: async (ids) => {
      const eligible = ids.filter((id) => get().approvals.some((a) => a.id === id && a.status === "pending" && a.risk !== "red"));
      if (eligible.length === 0) return;
      const res = await apiRequest<{ approvedIds: string[] }>("/api/approvals/batch", { method: "POST", body: { ids: eligible } });
      if (!res.ok) return fail("Batch approval failed", res.error);
      const approved = new Set(res.data?.approvedIds ?? []);
      set((s) => ({ approvals: s.approvals.map((a) => (approved.has(a.id) ? { ...a, status: "approved" } : a)) }));
      pushActivity({ type: "approval", message: `batch-approved ${approved.size} item(s)`, severity: "success" });
      get().pushToast({
        title: `Approved ${approved.size} of ${eligible.length}`,
        description: approved.size < eligible.length ? "Some items were no longer pending on the server." : undefined,
        variant: "success",
      });
    },

    rejectItem: async (id, reason) => {
      const item = get().approvals.find((a) => a.id === id);
      if (!item) return;
      const res = await optimistic(
        { approvals: get().approvals },
        (s) => ({ approvals: s.approvals.map((a) => (a.id === id ? { ...a, status: "rejected", rejectionReason: reason } : a)) }),
        `/api/approvals/${id}`,
        { method: "POST", body: { action: "reject", reason } },
        `Could not reject ${item.id}`
      );
      if (!res.ok) return;
      pushActivity({ type: "approval", message: `rejected ${item.id} (${reason})`, departmentId: item.departmentId, agentId: item.agentId, severity: "warn" });
      get().pushToast({ title: `Rejected ${item.id}`, description: reason, variant: "warning" });
    },

    askApprovalQuestion: async (id, question) => {
      const item = get().approvals.find((a) => a.id === id);
      if (!item) return;
      const res = await optimistic(
        { approvals: get().approvals },
        (s) => ({ approvals: s.approvals.map((a) => (a.id === id ? { ...a, status: "questioned", ownerQuestion: question } : a)) }),
        `/api/approvals/${id}`,
        { method: "POST", body: { action: "question", question } },
        "Question not sent"
      );
      if (!res.ok) return;
      pushActivity({ type: "question", message: `asked a clarifying question on ${item.id}: "${question}"`, departmentId: item.departmentId, agentId: item.agentId });
      get().pushToast({ title: "Question Sent to Agent", description: `Agent notified on ${item.id}.` });
    },

    moveKanbanTask: async (taskId, column) => {
      const task = get().kanbanTasks.find((t) => t.id === taskId);
      if (!task || task.column === column) return;
      const res = await optimistic(
        { kanbanTasks: get().kanbanTasks, projects: get().projects },
        (s) => {
          const kanbanTasks = s.kanbanTasks.map((t) => (t.id === taskId ? { ...t, column, updatedAt: new Date().toISOString() } : t));
          return {
            kanbanTasks,
            projects: s.projects.map((p) => (p.id === task.projectId ? { ...p, progress: computeProjectProgress(p.id, kanbanTasks) } : p)),
          };
        },
        `/api/projects/tasks/${taskId}`,
        { method: "PATCH", body: { column } },
        "Task move failed"
      );
      if (!res.ok) return;
      pushActivity({ type: "pr", message: `moved "${task.title}" to ${column.replace("_", " ")}`, agentId: task.assigneeAgentId });
      get().pushToast({ title: "Task Moved", description: `Moved to ${column.replace("_", " ")}.` });
    },

    dispatchTaskToSandbox: async (taskId) => {
      const task = get().kanbanTasks.find((t) => t.id === taskId);
      const res = await apiRequest<{ ok: boolean; jobId: string; branchName: string; transport: "bullmq_redis" | "local_async_fallback" }>(
        `/api/projects/tasks/${taskId}/dispatch`,
        { method: "POST" }
      );
      if (!res.ok || !res.data) {
        fail("Sandbox Dispatch Failed", res.error || "Could not enqueue task.");
        return false;
      }
      const data = res.data;
      set((s) => ({
        kanbanTasks: s.kanbanTasks.map((t) =>
          t.id === taskId ? { ...t, column: "in_progress", branchName: data.branchName, updatedAt: new Date().toISOString() } : t
        ),
      }));
      pushActivity({
        type: "pr",
        message: `dispatched "${task?.title ?? taskId}" to sandbox (${data.transport}) on ${data.branchName}`,
        agentId: task?.assigneeAgentId,
        severity: "success",
      });
      get().pushToast({
        title: "Pipeline Dispatched",
        description: `Running on ${data.branchName} via ${data.transport === "bullmq_redis" ? "BullMQ/Redis" : "async sandbox worker"}.`,
        variant: "success",
      });
      void get().refreshWorkspaceLive();
      return true;
    },

    connectGitHubApp: async (org, installationToken) => {
      const res = await apiRequest<{ ok: boolean; installation: GitHubInstallationSummary }>("/api/github/install", {
        method: "POST",
        body: { org, installationToken: installationToken || undefined },
      });
      if (!res.ok || !res.data?.installation) {
        fail("GitHub App Connection Failed", res.error || "Check organization name and token.");
        return false;
      }
      const inst = res.data.installation;
      set((s) => ({ githubInstallation: inst, company: { ...s.company, githubOrg: inst.org } }));
      get().pushToast({ title: "GitHub App Connected", description: `Synced ${inst.connectedRepos.length} repositories for ${inst.org}.`, variant: "success" });
      void get().refreshWorkspaceLive();
      return true;
    },

    disconnectGitHubApp: async () => {
      const res = await apiRequest("/api/github/install", { method: "DELETE" });
      if (!res.ok) return fail("GitHub disconnect failed", res.error);
      set({ githubInstallation: null });
      get().pushToast({ title: "GitHub App Disconnected", variant: "warning" });
      void get().refreshWorkspaceLive();
    },

    saveDiscordConnection: async (input) => {
      const res = await apiRequest<{ ok: boolean; connection: DiscordConnectionSummary }>("/api/discord/connection", { method: "POST", body: input });
      if (!res.ok || !res.data?.connection) {
        fail("Discord Save Failed", res.error || "Check Guild ID and server name.");
        return false;
      }
      const conn = res.data.connection;
      set((s) => ({ discordConnection: conn, company: { ...s.company, discordConnected: conn.connected, discordServer: conn.guildName } }));
      get().pushToast({ title: "Discord Control Plane Saved", description: `Linked guild ${conn.guildName}.`, variant: "success" });
      return true;
    },

    disconnectDiscord: async () => {
      const res = await apiRequest("/api/discord/connection", { method: "DELETE" });
      if (!res.ok) return fail("Discord disconnect failed", res.error);
      set((s) => ({
        discordConnection: s.discordConnection ? { ...s.discordConnection, connected: false } : null,
        company: { ...s.company, discordConnected: false },
      }));
      get().pushToast({ title: "Discord Disconnected", variant: "warning" });
    },

    runHrEvaluation: async () => {
      const res = await apiRequest<{ ok: boolean; summaries: { agentName: string; score: number }[] }>("/api/hr", { method: "POST", body: {} });
      if (!res.ok) return fail("HR Evaluation Failed", res.error);
      await get().refreshWorkspaceLive();
      get().pushToast({ title: "HR Evaluation Complete", description: `Scored ${res.data?.summaries?.length ?? 0} agents.`, variant: "success" });
    },

    approveTraining: async (trainingId) => {
      const req = get().trainingRequests.find((t) => t.id === trainingId);
      if (!req) return;
      const res = await apiRequest<{ ok: boolean; blocked?: boolean; error?: string }>("/api/training", {
        method: "POST",
        body: { action: "approve", trainingId },
      });
      if (!res.ok || res.data?.blocked) {
        fail("Training Blocked", res.error || res.data?.error || "Golden-task gate rejected the change.");
        await get().refreshWorkspaceLive();
        return;
      }
      const agent = get().agents.find((a) => a.id === req.agentId);
      pushActivity({ type: "training", message: `approved training ${req.id} for ${agent?.name ?? req.agentId}`, agentId: req.agentId, severity: "success" });
      get().pushToast({ title: `Training ${req.id} Applied`, variant: "success" });
      await get().refreshWorkspaceLive();
    },

    rollbackTraining: async (trainingId) => {
      const req = get().trainingRequests.find((t) => t.id === trainingId);
      if (!req) return;
      const res = await apiRequest("/api/training", { method: "POST", body: { action: "rollback", trainingId } });
      if (!res.ok) return fail("Rollback failed", res.error);
      get().pushToast({ title: `Rolled back ${req.id}`, description: `Restored ${req.versionFrom}.`, variant: "warning" });
      await get().refreshWorkspaceLive();
    },

    addKnowledgeDoc: async (doc) => {
      const res = await apiRequest<{ doc: KnowledgeDoc }>("/api/knowledge", { method: "POST", body: doc });
      if (!res.ok || !res.data?.doc) {
        fail("Upload failed", res.error);
        return false;
      }
      const entry = { ...res.data.doc, departmentId: doc.departmentId };
      set((s) => ({ knowledgeDocs: [entry, ...s.knowledgeDocs] }));
      pushActivity({ type: "agent_state", message: `added Knowledge Base doc "${entry.title}"`, departmentId: doc.departmentId, severity: "success" });
      get().pushToast({ title: "Document Indexed", description: `"${entry.title}" is available to agents.`, variant: "success" });
      return true;
    },

    deleteKnowledgeDoc: async (docId) => {
      const res = await optimistic(
        { knowledgeDocs: get().knowledgeDocs },
        (s) => ({ knowledgeDocs: s.knowledgeDocs.filter((d) => d.id !== docId) }),
        `/api/knowledge/${docId}`,
        { method: "DELETE" },
        "Delete failed"
      );
      if (res.ok) get().pushToast({ title: "Document Removed", variant: "warning" });
    },

    updateKnowledgeDoc: async (docId, title, content) => {
      const res = await optimistic(
        { knowledgeDocs: get().knowledgeDocs },
        (s) => ({
          knowledgeDocs: s.knowledgeDocs.map((d) =>
            d.id === docId ? { ...d, title, content, summary: content.slice(0, 120), updatedAt: new Date().toISOString() } : d
          ),
        }),
        `/api/knowledge/${docId}`,
        { method: "PATCH", body: { title, content } },
        "Document update failed"
      );
      if (res.ok) get().pushToast({ title: "Document Updated", description: `"${title}" re-indexed.`, variant: "success" });
    },

    updateAIProviderAuth: async (providerId, authMethod, data) => {
      const res = await apiRequest<{ connection: AIProviderConnection; pingStatus?: string }>("/api/providers", {
        method: "POST",
        body: {
          provider: providerId,
          authMethod,
          rawApiKey: data.rawApiKey,
          accountEmail: data.accountEmail || undefined,
          subscriptionPlan: data.subscriptionPlan || undefined,
        },
      });
      if (!res.ok || !res.data?.connection) {
        fail("Credential not saved", res.error);
        return false;
      }
      const conn = res.data.connection;
      set((s) => ({
        aiConnections: s.aiConnections.some((c) => c.providerId === providerId)
          ? s.aiConnections.map((c) => (c.providerId === providerId ? conn : c))
          : [...s.aiConnections, conn],
      }));
      pushActivity({ type: "agent_state", message: `configured ${conn.name ?? providerId} (${authMethod === "cli_oauth" ? "CLI session" : "API key"})`, severity: "success" });
      get().pushToast({
        title: `${conn.name ?? providerId} Connected`,
        description:
          authMethod === "api_key"
            ? res.data.pingStatus === "verified"
              ? "API key verified with the provider and encrypted."
              : "API key format accepted and encrypted (live verification unavailable)."
            : "CLI session saved.",
        variant: "success",
      });
      return true;
    },

    refreshCLISession: async (providerId) => {
      const res = await apiRequest<{ connection?: Partial<AIProviderConnection> }>(`/api/providers/${providerId}`, {
        method: "PATCH",
        body: { action: "refresh_cli" },
      });
      if (!res.ok) return fail("Session refresh failed", res.error);
      const r = await apiRequest<{ providers: AIProviderConnection[] }>("/api/providers");
      if (r.ok && r.data) set({ aiConnections: r.data.providers });
      get().pushToast({ title: "CLI Session Refreshed", variant: "success" });
    },

    disconnectAIProvider: async (providerId) => {
      const conn = get().aiConnections.find((c) => c.providerId === providerId);
      const res = await optimistic(
        { aiConnections: get().aiConnections },
        (s) => ({ aiConnections: s.aiConnections.map((c) => (c.providerId === providerId ? { ...c, status: "disconnected" } : c)) }),
        `/api/providers?provider=${encodeURIComponent(providerId)}`,
        { method: "DELETE" },
        "Disconnect failed"
      );
      if (!res.ok) return;
      pushActivity({ type: "agent_state", message: `disconnected ${conn?.name ?? providerId} credentials`, severity: "warn" });
      get().pushToast({ title: `${conn?.name ?? providerId} Disconnected`, variant: "warning" });
    },

    updateAgentCredentialSource: async (agentId, credentialSource) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const res = await optimistic(
        { agents: get().agents },
        (s) => ({ agents: s.agents.map((a) => (a.id === agentId ? { ...a, credentialSource } : a)) }),
        `/api/agents/${agentId}`,
        { method: "PATCH", body: { credentialSource } },
        "Credential source update failed"
      );
      if (!res.ok) return;
      get().pushToast({
        title: "Credential Source Updated",
        description: `${target.name} routed to ${
          credentialSource === "cli_session" ? "CLI Subscription Session" : credentialSource === "api_key" ? "Direct API Key" : "Workspace Default"
        }.`,
        variant: "success",
      });
    },

    resolveAlert: async (alertId) => {
      const res = await optimistic(
        { alerts: get().alerts },
        (s) => ({ alerts: s.alerts.map((a) => (a.id === alertId ? { ...a, resolved: true } : a)) }),
        `/api/alerts/${alertId}`,
        { method: "PATCH" },
        "Could not resolve alert"
      );
      if (res.ok) get().pushToast({ title: "Alert Resolved", variant: "success" });
    },

    answerQuestion: async (questionId, answer) => {
      const q = get().questions.find((item) => item.id === questionId);
      if (!q) return;
      const agent = get().agents.find((a) => a.id === q.agentId);
      const res = await optimistic(
        { questions: get().questions },
        (s) => ({
          questions: s.questions.map((item) =>
            item.id === questionId ? { ...item, status: "answered", answer, answeredAt: new Date().toISOString() } : item
          ),
        }),
        `/api/questions/${questionId}`,
        { method: "POST", body: { answer } },
        "Answer not sent"
      );
      if (!res.ok) return;
      pushActivity({ type: "question", message: `answered ${agent?.name ?? "agent"}'s question (${questionId})`, agentId: q.agentId, severity: "success" });
      get().pushToast({ title: "Answer Sent", description: `${agent?.name ?? "Agent"} has been notified.`, variant: "success" });
      void get().refreshWorkspaceLive();
    },

    updateCompanyProfile: async (companyName) => {
      const trimmed = companyName.trim();
      if (!trimmed) return;
      const res = await optimistic(
        { company: get().company },
        (s) => ({ company: { ...s.company, name: trimmed } }),
        "/api/workspace",
        { method: "PATCH", body: { name: trimmed } },
        "Profile not saved"
      );
      if (res.ok) get().pushToast({ title: "Profile Saved", description: `Workspace name updated to ${trimmed}.`, variant: "success" });
    },

    updateNotificationSetting: async (key, channel, value) => {
      const res = await optimistic(
        { notificationSettings: get().notificationSettings },
        (s) => ({ notificationSettings: { ...s.notificationSettings, [key]: { ...s.notificationSettings[key], [channel]: value } } }),
        "/api/settings",
        { method: "PATCH", body: { key, channel, value } },
        "Preference not saved"
      );
      if (res.ok) get().pushToast({ title: "Notification Preference Recorded" });
    },

    inviteTeamMember: async (name, email, role) => {
      const res = await apiRequest("/api/settings", { method: "POST", body: { name, email, role } });
      if (!res.ok) {
        fail("Invitation failed", res.error);
        return false;
      }
      get().pushToast({ title: "Invitation Recorded", description: `${email} (${role}) was logged in the audit trail.`, variant: "success" });
      void get().refreshWorkspaceLive();
      return true;
    },
  };
});
