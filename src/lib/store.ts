"use client";

import { create } from "zustand";
import { PRODUCT_NAME, MOCK_NOW_MS } from "@/lib/config";
import { apiRequest, persistAsync } from "@/lib/api-client";
import { generateJarvisReply, getInitialMockWorkspace, ONBOARDING_TEMPLATES } from "@/lib/mock-data";
import type {
  ActivityItem,
  Agent,
  AgentBrief,
  AgentLevel,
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

const initial = getInitialMockWorkspace();

const makeId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

export interface NotificationSettings {
  approvals: { dashboard: boolean; discord: boolean; email: boolean };
  stuckAgents: { dashboard: boolean; discord: boolean; email: boolean };
  budgetWarnings: { dashboard: boolean; discord: boolean; email: boolean };
  weeklyReports: { dashboard: boolean; discord: boolean; email: boolean };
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
  toasts: ToastItem[];
  notificationSettings: NotificationSettings;
  apiKeys: { provider: "Claude (Anthropic)" | "OpenAI" | "Gemini (Google)"; masked: string; status: "Active" | "Standby"; lastUsed: string }[];

  // UI Actions
  hydratedFromServer: boolean;
  hydrateFromServer: () => Promise<void>;
  toggleTheme: () => void;
  setTheme: (theme: "light" | "dark") => void;
  setSearchOpen: (open: boolean) => void;
  setJarvisOpen: (open: boolean) => void;
  sendJarvisMessage: (text: string) => void;
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;

  // Company & Agent Controls
  setEmergencyPause: (paused: boolean) => void;
  setAgentStatus: (agentId: string, status: AgentStatus) => void;
  toggleDepartmentPause: (departmentId: string) => void;
  updateAgentModel: (agentId: string, model: ModelId) => void;
  updateAgentTokenLimit: (agentId: string, limit: number) => void;
  updateDepartmentTokenLimit: (departmentId: string, limit: number) => void;
  updateCompanyBudgets: (monthlyUsd: number, todayTokenLimit: number) => void;
  addAgentMemory: (agentId: string, key: string, value: string) => void;
  updateAgentMemory: (agentId: string, memoryId: string, value: string) => void;
  deleteAgentMemory: (agentId: string, memoryId: string) => void;
  rollbackAgentVersion: (agentId: string, version: string) => void;
  triggerAgentTraining: (agentId: string) => void;

  // Creation
  createDepartment: (input: { name: string; purpose: string; monthlyBudgetUsd: number; tokenLimit: number }) => string;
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
  }) => string;

  // Approvals
  approveItem: (id: string, editedNotes?: string, totpCode?: string) => Promise<{ ok: boolean; error?: string }>;
  batchApproveItems: (ids: string[]) => void;
  rejectItem: (id: string, reason: string) => void;
  askApprovalQuestion: (id: string, question: string) => void;

  // Projects / Kanban & Phase 1 Worker
  moveKanbanTask: (taskId: string, column: KanbanColumn) => void;
  dispatchTaskToSandbox: (taskId: string) => Promise<boolean>;
  refreshWorkspaceLive: () => Promise<void>;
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
  deleteKnowledgeDoc: (docId: string) => Promise<void>;
  updateKnowledgeDoc: (docId: string, title: string, content: string) => Promise<void>;

  // Training
  approveTraining: (trainingId: string) => void;
  rollbackTraining: (trainingId: string) => void;

  // Knowledge
  addKnowledgeDoc: (doc: { title: string; category: KnowledgeDoc["category"]; departmentId?: string; summary: string; content: string }) => void;

  // Connectors & AI Credentials
  toggleConnector: (connectorId: string) => void;
  approveConnectorChecklist: (connectorId: string) => void;
  updateAIProviderAuth: (
    providerId: AIProviderId,
    authMethod: AIAuthMethod,
    data: { apiKeyMasked?: string; accountEmail?: string; subscriptionPlan?: string }
  ) => void;
  refreshCLISession: (providerId: AIProviderId) => void;
  disconnectAIProvider: (providerId: AIProviderId) => void;
  updateAgentCredentialSource: (agentId: string, credentialSource: CredentialSource) => void;

  // Alerts & Questions
  resolveAlert: (alertId: string) => void;
  answerQuestion: (questionId: string, answer: string) => void;

  // Settings & Onboarding
  updateCompanyProfile: (companyName: string) => void;
  updateNotificationSetting: (
    key: keyof NotificationSettings,
    channel: "dashboard" | "discord" | "email",
    value: boolean
  ) => void;
  inviteTeamMember: (name: string, email: string, role: TeamRole) => void;
  applyOnboarding: (input: {
    companyName: string;
    githubOrg: string;
    provider?: "Claude (Anthropic)" | "OpenAI" | "Gemini (Google)";
    apiKeyMasked?: string;
    template: "Web Agency" | "App Studio" | "Startup";
    configuredConnections?: AIProviderConnection[];
  }) => void;
}

const INITIAL_JARVIS_MESSAGES: JarvisMessage[] = [
  {
    id: "jm-1",
    sender: "jarvis",
    text: "Welcome back. 8 agents are actively shipping, QA is behind due to Tessa's checkout E2E loop, and 6 approvals (2 Red) are waiting in your inbox.",
    timestamp: new Date(MOCK_NOW_MS).toISOString(),
    actionLink: { label: "Review Pending Approvals", href: "/app/approvals" },
  },
];

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => {
  const pushActivity = (item: Omit<ActivityItem, "id" | "timestamp">) => {
    const entry: ActivityItem = {
      ...item,
      id: makeId("act"),
      timestamp: new Date().toISOString(),
    };
    set((s) => ({ activity: [entry, ...s.activity] }));
  };

  const pushAudit = (entry: Omit<AuditLogEntry, "id" | "timestamp">) => {
    set((s) => ({
      auditLog: [{ ...entry, id: makeId("aud"), timestamp: new Date().toISOString() }, ...s.auditLog],
    }));
  };

  return {
    ...initial,
    sandboxRuns: [],
    githubInstallation: null,
    discordConnection: null,
    skills: [],
    currentUser: null,
    platformAnnouncement: null,
    theme: "light",
    searchOpen: false,
    jarvisOpen: false,
    jarvisMessages: INITIAL_JARVIS_MESSAGES,
    toasts: [],
    notificationSettings: {
      approvals: { dashboard: true, discord: true, email: true },
      stuckAgents: { dashboard: true, discord: true, email: false },
      budgetWarnings: { dashboard: true, discord: true, email: true },
      weeklyReports: { dashboard: true, discord: false, email: true },
    },
    apiKeys: [
      { provider: "Claude (Anthropic)", masked: "sk-ant-api03-••••••••••••••8F2K", status: "Active", lastUsed: "1m ago" },
      { provider: "OpenAI", masked: "sk-proj-••••••••••••••••••9A4L", status: "Active", lastUsed: "14m ago" },
      { provider: "Gemini (Google)", masked: "AIzaSy•••••••••••••••••••3Q1M", status: "Active", lastUsed: "9m ago" },
    ],

    hydratedFromServer: false,
    hydrateFromServer: async () => {
      if (get().hydratedFromServer) return;
      const [wsRes, provRes, auditRes] = await Promise.all([
        apiRequest<{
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
          };
          departments?: { id: string; name: string; purpose: string; paused: boolean; dailyTokenLimit: number; monthlyBudgetUsd: number; roomColor: string }[];
          agents?: { id: string; departmentId: string; name: string; role: string; level: AgentLevel; status: AgentStatus; model: ModelId; credentialSource: CredentialSource; dailyTokenLimit: number; score: number }[];
          approvals?: {
            id: string;
            agentId: string;
            departmentId: string;
            title: string;
            risk: "green" | "yellow" | "red";
            status: "pending" | "approved" | "rejected" | "questioned";
            payload: { what: string; why: string; benefit: string; riskDetail: string; cost: string; editedNotes?: string; rejectionReason?: string; ownerQuestion?: string; bundleGroup?: string };
            source: { evidence: string[]; system?: ApprovalItem["source"]["system"]; reference?: string; href?: string };
            expiresAt: string;
            createdAt: string;
          }[];
          alerts?: {
            id: string;
            title: string;
            description: string;
            severity: AlertItem["severity"];
            category: AlertItem["category"];
            agentId?: string;
            resolved: boolean;
            createdAt?: string;
          }[];
          mcpConnectors?: Connector[];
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
          sandboxSummary?: {
            activeSandboxes: number;
            maxSandboxes: number;
            runs: SandboxRunSummary[];
          };
          discordConnection?: DiscordConnectionSummary | null;
          questions?: HumanQuestion[];
          trainingRequests?: TrainingRequest[];
          knowledgeDocs?: KnowledgeDoc[];
          invoices?: Invoice[];
          skills?: WorkspaceSkillSummary[];
          teamMembers?: TeamMember[];
          usageSummary?: { apiSpendUsd?: number; apiTokens?: number; cliTokens?: number; todayTokens?: number; monthlySpentUsd?: number };
        }>("/api/workspace"),
        apiRequest<{ providers: AIProviderConnection[] }>("/api/providers"),
        apiRequest<{ auditLog: AuditLogEntry[] }>("/api/audit-logs"),
      ]);

      set((s) => {
        const ws = wsRes.data?.workspace;
        const nextCompany = ws
          ? {
              ...s.company,
              id: ws.id,
              name: ws.name,
              plan: ws.plan,
              emergencyPaused: ws.companyPaused,
              monthlyBudgetUsd: ws.monthlyBudgetUsd,
              monthlySpentUsd: wsRes.data?.usageSummary?.monthlySpentUsd ?? wsRes.data?.usageSummary?.apiSpendUsd ?? 0,
              todayTokens: wsRes.data?.usageSummary?.todayTokens ?? 0,
              todayTokenLimit: ws.dailyTokenLimit,
              storageUsedGb: ws.storageUsedGb,
              storageQuotaGb: ws.storageQuotaGb,
              activeSandboxes: wsRes.data?.sandboxSummary?.activeSandboxes ?? 0,
              maxSandboxes: wsRes.data?.sandboxSummary?.maxSandboxes ?? s.company.maxSandboxes,
              githubOrg: ws.githubOrg || "",
              discordConnected: Boolean(wsRes.data?.discordConnection?.connected),
              template: ws.template,
            }
          : s.company;

        const serverDepts = wsRes.data?.departments ?? [];
        const existingDeptMap = new Map(s.departments.map((d) => [d.id, d]));
        const nextDepartments: Department[] =
          ws && serverDepts.length > 0
            ? serverDepts.map((live) => {
                const ex = existingDeptMap.get(live.id);
                if (ex) return { ...ex, name: live.name, purpose: live.purpose, paused: live.paused, tokenLimit: live.dailyTokenLimit };
                return {
                  id: live.id,
                  name: live.name,
                  purpose: live.purpose,
                  health: live.paused ? "yellow" : "green",
                  monthlyBudgetUsd: live.monthlyBudgetUsd,
                  spentUsd: 0,
                  tokenLimit: live.dailyTokenLimit,
                  tokensUsed: 0,
                  leadAgentId: "",
                  roomColor: live.roomColor || "indigo",
                  paused: live.paused,
                  performanceHistory: [],
                };
              })
            : ws
            ? []
            : s.departments;

        const serverAgents = wsRes.data?.agents ?? [];
        const existingAgentMap = new Map(s.agents.map((a) => [a.id, a]));
        const nextAgents: Agent[] =
          ws && serverAgents.length > 0
            ? serverAgents.map((live, idx) => {
                const ex = existingAgentMap.get(live.id);
                if (ex) {
                  return {
                    ...ex,
                    status: live.status,
                    model: live.model,
                    credentialSource: live.credentialSource,
                    tokenLimit: live.dailyTokenLimit,
                    score: live.score,
                    level: live.level,
                  };
                }
                const initials = live.name
                  .split(" ")
                  .map((p) => p[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase();
                return {
                  id: live.id,
                  name: live.name,
                  role: live.role,
                  avatarInitials: initials || "AI",
                  avatarColor: "bg-indigo-600",
                  departmentId: live.departmentId,
                  status: live.status,
                  model: live.model,
                  level: live.level,
                  credentialSource: live.credentialSource,
                  score: live.score,
                  tokensUsed: 0,
                  tokenLimit: live.dailyTokenLimit,
                  costTodayUsd: 0,
                  runtimeHours: 0,
                  tasksCompleted: 0,
                  cacheHitRate: 40,
                  currentTask: "Ready for tasks",
                  needsTraining: live.score < 80,
                  hrSummary: "Provisioned via MySQL workspace.",
                  hrRecommendations: ["Ready for autonomous task assignment."],
                  brief: { purpose: live.role, job: "Deliver scoped PRs", kpis: [], boundaries: [] },
                  tools: ["GitHub", "Terminal"],
                  memory: [],
                  versions: [{ version: "v1.0.0", date: new Date().toISOString().slice(0, 10), summary: "Initial brief", score: live.score, active: true }],
                  firewall: { allowedRepos: [], networkAccess: "Sandbox Only", canMergeMain: false, canDeployProd: false, maxFilesPerPr: 15, piiRedaction: true },
                  history: [],
                  replayTimeline: [],
                  deskSlot: idx,
                };
              })
            : ws
            ? []
            : s.agents;

        const liveApprovals: ApprovalItem[] = (wsRes.data?.approvals ?? []).map((ap) => {
          const existing = s.approvals.find((x) => x.id === ap.id);
          return {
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
              system: ap.source.system ?? existing?.source.system ?? "GitHub PR",
              reference: ap.source.reference ?? existing?.source.reference ?? ap.id,
              href: ap.source.href ?? existing?.source.href,
            },
            evidence: ap.source.evidence ?? existing?.evidence ?? [],
            createdAt: typeof ap.createdAt === "string" ? ap.createdAt : new Date().toISOString(),
            expiresAt: typeof ap.expiresAt === "string" ? ap.expiresAt : new Date(Date.now() + 72 * 3_600_000).toISOString(),
            bundleGroup: ap.payload.bundleGroup,
            editedNotes: ap.payload.editedNotes,
            rejectionReason: ap.payload.rejectionReason,
            ownerQuestion: ap.payload.ownerQuestion,
          };
        });

        const liveProjects: Project[] = (wsRes.data?.projects ?? []).map((p) => {
          const existing = s.projects.find((x) => x.id === p.id);
          return {
            id: p.id,
            name: p.name,
            description: p.description,
            departmentIds: p.departmentIds,
            status: p.status,
            repo: p.repo,
            branch: p.branch,
            progress: existing?.progress ?? 60,
            qualityGates: p.qualityGates,
            pullRequests: existing?.pullRequests ?? [],
          };
        });

        const ghInst = wsRes.data?.githubInstallation ?? null;
        const nextConnectors = ghInst
          ? s.connectors.map((c) =>
              c.name.toLowerCase().includes("github")
                ? {
                    ...c,
                    connected: ghInst.status === "active",
                    accountLabel: `${ghInst.org} (${ghInst.connectedRepos.length} repos)`,
                    lastSync: ghInst.updatedAt,
                    checklistApproved: true,
                  }
                : c
            )
          : s.connectors;

        return {
          hydratedFromServer: true,
          currentUser: wsRes.data?.currentUser ?? s.currentUser,
          platformAnnouncement: wsRes.data?.platformAnnouncement ?? null,
          company: nextCompany,
          departments: nextDepartments,
          agents: nextAgents,
          projects: ws ? liveProjects : s.projects,
          kanbanTasks: ws ? (wsRes.data?.projectTasks ?? []) : s.kanbanTasks,
          approvals: ws ? liveApprovals : s.approvals,
          alerts: ws
            ? (wsRes.data?.alerts ?? []).map((al) => ({
                id: al.id,
                title: al.title,
                description: al.description,
                severity: al.severity,
                category: al.category,
                agentId: al.agentId,
                createdAt: typeof al.createdAt === "string" ? al.createdAt : new Date().toISOString(),
                resolved: al.resolved,
              }))
            : s.alerts,
          connectors: ws ? (wsRes.data?.mcpConnectors ?? []) : nextConnectors,
          githubInstallation: ghInst,
          discordConnection: ws ? (wsRes.data?.discordConnection ?? null) : s.discordConnection,
          sandboxRuns: ws ? (wsRes.data?.sandboxSummary?.runs ?? []) : s.sandboxRuns,
          questions: ws ? (wsRes.data?.questions ?? []) : s.questions,
          trainingRequests: ws ? (wsRes.data?.trainingRequests ?? []) : s.trainingRequests,
          knowledgeDocs: ws ? (wsRes.data?.knowledgeDocs ?? []) : s.knowledgeDocs,
          invoices: ws ? (wsRes.data?.invoices ?? []) : s.invoices,
          teamMembers: ws ? (wsRes.data?.teamMembers ?? []) : s.teamMembers,
          skills: ws ? (wsRes.data?.skills ?? []) : s.skills,
          aiConnections: provRes.ok ? (provRes.data?.providers ?? []) : ws ? [] : s.aiConnections,
          auditLog: auditRes.ok ? (auditRes.data?.auditLog ?? []) : ws ? [] : s.auditLog,
        };
      });
    },

    refreshWorkspaceLive: async () => {
      set({ hydratedFromServer: false });
      await get().hydrateFromServer();
    },

    toggleTheme: () => set((s) => ({ theme: s.theme === "light" ? "dark" : "light" })),
    setTheme: (theme) => set({ theme }),
    setSearchOpen: (searchOpen) => set({ searchOpen }),
    setJarvisOpen: (jarvisOpen) => set({ jarvisOpen }),

    pushToast: (toast) => {
      const id = makeId("toast");
      set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
      setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 4200);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    sendJarvisMessage: (text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const userMsg: JarvisMessage = {
        id: makeId("jm"),
        sender: "user",
        text: trimmed,
        timestamp: new Date().toISOString(),
      };
      set((s) => ({ jarvisMessages: [...s.jarvisMessages, userMsg] }));

      void apiRequest<{ reply: string; actionLink?: { label: string; href: string } }>("/api/jarvis/chat", {
        method: "POST",
        body: { message: trimmed },
      }).then((res) => {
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
        const state = get();
        const replyBody = generateJarvisReply(trimmed, {
          company: state.company,
          departments: state.departments,
          agents: state.agents,
          pendingApprovalsCount: state.approvals.filter((a) => a.status === "pending").length,
          openQuestionsCount: state.questions.filter((q) => q.status === "open").length,
          pendingTrainingCount: state.trainingRequests.filter((t) => t.status === "pending").length,
        });
        set((s) => ({
          jarvisMessages: [
            ...s.jarvisMessages,
            { ...replyBody, id: makeId("jm"), timestamp: new Date().toISOString() },
          ],
        }));
      });
    },

    setEmergencyPause: (paused) => {
      persistAsync("/api/control/emergency", { method: "POST", body: { paused } });
      set((s) => ({
        company: { ...s.company, emergencyPaused: paused },
        departments: s.departments.map((d) => ({ ...d, paused })),
        agents: s.agents.map((a) => ({
          ...a,
          status: paused ? "stopped" : a.status === "stopped" && !a.needsTraining ? "working" : a.status,
        })),
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan (Owner)",
        message: paused
          ? "activated EMERGENCY OFF — all departments and agents halted immediately"
          : "resumed company operations across active departments",
        severity: paused ? "danger" : "success",
      });
      pushAudit({
        actor: "Alex Morgan",
        action: paused ? "Emergency Pause All" : "Resume Company Operations",
        target: get().company.name,
        approvedBy: "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({
        title: paused ? "Emergency Off Activated" : "Operations Resumed",
        description: paused
          ? "All AI agents and sandbox workers have been halted."
          : "Healthy agents have resumed their assigned tasks.",
        variant: paused ? "destructive" : "success",
      });
    },

    setAgentStatus: (agentId, status) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      persistAsync(`/api/control/agents/${agentId}`, { method: "PATCH", body: { status } });
      set((s) => ({
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, status } : a)),
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `set ${target.name} (${target.role}) to ${status.toUpperCase()}`,
        agentId,
        departmentId: target.departmentId,
        severity: status === "stopped" ? "warn" : status === "working" ? "success" : "normal",
      });
      pushAudit({
        actor: "Alex Morgan",
        action: `Change agent status -> ${status}`,
        target: target.name,
        approvedBy: "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({
        title: `${target.name} is now ${status}`,
        description: `Status updated across Office floor plan and live feed.`,
        variant: status === "working" ? "success" : "default",
      });
    },

    toggleDepartmentPause: (departmentId) => {
      const dept = get().departments.find((d) => d.id === departmentId);
      if (!dept) return;
      const nextPaused = !dept.paused;
      persistAsync(`/api/control/departments/${departmentId}`, { method: "PATCH", body: { paused: nextPaused } });
      set((s) => ({
        departments: s.departments.map((d) => (d.id === departmentId ? { ...d, paused: nextPaused } : d)),
        agents: s.agents.map((a) =>
          a.departmentId === departmentId
            ? { ...a, status: nextPaused ? "stopped" : a.needsTraining ? "idle" : "working" }
            : a
        ),
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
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

    updateAgentModel: (agentId, model) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      persistAsync(`/api/agents/${agentId}`, { method: "PATCH", body: { model } });
      set((s) => ({
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, model } : a)),
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `switched ${target.name}'s model to ${model}`,
        agentId,
        departmentId: target.departmentId,
      });
      get().pushToast({ title: "Model Updated", description: `${target.name} now runs on ${model}.`, variant: "success" });
    },

    updateAgentTokenLimit: (agentId, limit) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      persistAsync(`/api/agents/${agentId}`, { method: "PATCH", body: { tokenLimit: limit } });
      set((s) => ({
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, tokenLimit: limit } : a)),
      }));
      pushActivity({
        type: "budget",
        actor: "Alex Morgan",
        message: `set ${target.name}'s daily token limit to ${(limit / 1000).toFixed(0)}K`,
        agentId,
        departmentId: target.departmentId,
      });
      get().pushToast({
        title: "Token Limit Updated",
        description: `${target.name} cap updated to ${(limit / 1000).toFixed(0)}K tokens/day.`,
        variant: "success",
      });
    },

    updateDepartmentTokenLimit: (departmentId, limit) => {
      const dept = get().departments.find((d) => d.id === departmentId);
      if (!dept) return;
      persistAsync(`/api/departments/${departmentId}`, { method: "PATCH", body: { tokenLimit: limit } });
      set((s) => ({
        departments: s.departments.map((d) => (d.id === departmentId ? { ...d, tokenLimit: limit } : d)),
      }));
      pushActivity({
        type: "budget",
        actor: "Alex Morgan",
        message: `updated ${dept.name} daily token ceiling to ${(limit / 1_000_000).toFixed(2)}M`,
        departmentId,
      });
      get().pushToast({
        title: "Department Cap Updated",
        description: `${dept.name} progress bar and auto-pause threshold recalculated.`,
        variant: "success",
      });
    },

    updateCompanyBudgets: (monthlyUsd, todayTokenLimit) => {
      persistAsync("/api/workspace", { method: "PATCH", body: { monthlyBudgetUsd: monthlyUsd, todayTokenLimit } });
      set((s) => ({
        company: { ...s.company, monthlyBudgetUsd: monthlyUsd, todayTokenLimit },
      }));
      pushActivity({
        type: "budget",
        actor: "Alex Morgan",
        message: `updated company budget to $${monthlyUsd}/mo and ${(todayTokenLimit / 1_000_000).toFixed(2)}M tokens/day`,
      });
      get().pushToast({ title: "Company Budget Saved", description: "Top bar and forecast widgets updated.", variant: "success" });
    },

    addAgentMemory: (agentId, key, value) => {
      set((s) => ({
        agents: s.agents.map((a) =>
          a.id === agentId
            ? { ...a, memory: [{ id: makeId("mem"), key, value, updatedAt: new Date().toISOString() }, ...a.memory] }
            : a
        ),
      }));
      get().pushToast({ title: "Memory Saved", description: `Added "${key}" to agent long-term memory.`, variant: "success" });
    },

    updateAgentMemory: (agentId, memoryId, value) => {
      set((s) => ({
        agents: s.agents.map((a) =>
          a.id === agentId
            ? {
                ...a,
                memory: a.memory.map((m) =>
                  m.id === memoryId ? { ...m, value, updatedAt: new Date().toISOString() } : m
                ),
              }
            : a
        ),
      }));
      get().pushToast({ title: "Memory Updated", variant: "success" });
    },

    deleteAgentMemory: (agentId, memoryId) => {
      set((s) => ({
        agents: s.agents.map((a) =>
          a.id === agentId ? { ...a, memory: a.memory.filter((m) => m.id !== memoryId) } : a
        ),
      }));
      get().pushToast({ title: "Memory Entry Removed" });
    },

    rollbackAgentVersion: (agentId, version) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const ver = target.versions.find((v) => v.version === version);
      if (!ver) return;
      persistAsync("/api/training", { method: "POST", body: { action: "rollback", agentId, version } });
      set((s) => ({
        agents: s.agents.map((a) =>
          a.id === agentId
            ? {
                ...a,
                score: ver.score,
                versions: a.versions.map((v) => ({ ...v, active: v.version === version })),
              }
            : a
        ),
      }));
      pushActivity({
        type: "training",
        actor: "Alex Morgan",
        message: `rolled back ${target.name} to prompt snapshot ${version}`,
        agentId,
        departmentId: target.departmentId,
        severity: "warn",
      });
      get().pushToast({ title: `Rolled back to ${version}`, description: `${target.name} restored to ${version}.`, variant: "warning" });
    },

    triggerAgentTraining: (agentId) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      const existing = get().trainingRequests.find((t) => t.agentId === agentId && t.status === "pending");
      if (existing) {
        get().pushToast({ title: "Training Already Queued", description: `${existing.id} is ready in the Training tab.` });
        return;
      }
      const nextVerNum = target.versions.length + 1;
      const req: TrainingRequest = {
        id: `TRN-${Math.floor(210 + Math.random() * 700)}`,
        agentId,
        proposedBy: "HR Evaluator",
        title: `Brief Alignment & Golden-Task Refresh for ${target.name}`,
        reason: "Manually requested from agent profile to tighten brief KPIs and prompt cache efficiency.",
        beforeScore: target.score,
        afterScore: Math.min(99, target.score + 8),
        status: "pending",
        versionFrom: target.versions[0]?.version ?? "v1.0",
        versionTo: `v${nextVerNum}.0`,
        createdAt: new Date().toISOString(),
        proposedChanges: [
          "Reinforce boundary constraints from Agent Brief.",
          "Add 2 high-scoring golden task exemplars from recent PRs.",
        ],
        goldenTasks: [
          { name: "Adhere strictly to brief boundaries", before: "fail", after: "pass" },
          { name: "Maintain prompt cache hit rate >= 75%", before: "pass", after: "pass" },
        ],
      };
      set((s) => ({ trainingRequests: [req, ...s.trainingRequests] }));
      pushActivity({
        type: "training",
        actor: "Alex Morgan",
        message: `queued training request ${req.id} for ${target.name}`,
        agentId,
        departmentId: target.departmentId,
      });
      get().pushToast({ title: "Training Requested", description: `${req.id} added to Training queue.`, variant: "success" });
    },

    createDepartment: ({ name, purpose, monthlyBudgetUsd, tokenLimit }) => {
      const id = makeId("dept");
      const colors = ["indigo", "cyan", "teal", "emerald", "violet", "amber"];
      const roomColor = colors[get().departments.length % colors.length];
      const newDept: Department = {
        id,
        name,
        purpose,
        health: "green",
        monthlyBudgetUsd,
        spentUsd: 0,
        tokenLimit,
        tokensUsed: 0,
        leadAgentId: "",
        roomColor,
        paused: false,
        performanceHistory: [
          { day: "Mon", score: 88, tasks: 0, tokensK: 0 },
          { day: "Tue", score: 89, tasks: 0, tokensK: 0 },
          { day: "Wed", score: 90, tasks: 0, tokensK: 0 },
          { day: "Thu", score: 90, tasks: 0, tokensK: 0 },
          { day: "Fri", score: 91, tasks: 0, tokensK: 0 },
          { day: "Sat", score: 91, tasks: 0, tokensK: 0 },
          { day: "Sun", score: 92, tasks: 0, tokensK: 0 },
        ],
      };
      set((s) => ({ departments: [...s.departments, newDept] }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `created new department "${name}" ($${monthlyBudgetUsd}/mo budget)`,
        departmentId: id,
        severity: "success",
      });
      get().pushToast({ title: "Department Created", description: `${name} room is now open on the Office floor plan.`, variant: "success" });
      return id;
    },

    createAgent: (input) => {
      const id = makeId("ag");
      const parts = input.name.trim().split(/\s+/);
      const initials = (parts[0]?.[0] ?? "A") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "I");
      const palette = ["bg-indigo-600", "bg-emerald-600", "bg-violet-600", "bg-blue-600", "bg-teal-600", "bg-amber-600"];
      const deptAgents = get().agents.filter((a) => a.departmentId === input.departmentId);
      const newAgent: Agent = {
        id,
        name: input.name,
        role: input.role,
        avatarInitials: initials.toUpperCase(),
        avatarColor: palette[get().agents.length % palette.length],
        departmentId: input.departmentId,
        status: "working",
        model: input.model,
        level: input.level,
        credentialSource: input.credentialSource ?? "auto",
        score: 90,
        tokensUsed: 0,
        tokenLimit: input.tokenLimit,
        costTodayUsd: 0,
        runtimeHours: 0.1,
        tasksCompleted: 0,
        cacheHitRate: 75,
        currentTask: "Onboarding onto department Knowledge Base & repository brief",
        needsTraining: false,
        hrSummary: "Newly hired agent — initial brief and guardrails verified.",
        hrRecommendations: ["Monitor first 5 completed tasks for brief alignment."],
        brief: input.brief,
        tools: input.tools,
        memory: [
          {
            id: makeId("mem"),
            key: "Onboarding Brief",
            value: input.brief.purpose,
            updatedAt: new Date().toISOString(),
          },
        ],
        versions: [
          {
            version: "v1.0",
            date: new Date().toISOString().slice(0, 10),
            summary: "Initial hired agent brief",
            score: 90,
            active: true,
          },
        ],
        firewall: {
          allowedRepos: [`${get().company.githubOrg}/pulse-saas`],
          networkAccess: "Sandbox Only",
          canMergeMain: false,
          canDeployProd: false,
          maxFilesPerPr: 15,
          piiRedaction: true,
        },
        history: [],
        replayTimeline: [
          {
            id: makeId("rep"),
            timestamp: new Date().toISOString(),
            action: "Agent provisioned in sandbox",
            tool: `${PRODUCT_NAME} Runtime`,
            status: "ok",
            tokens: 1200,
            detail: `Loaded ${input.tools.length} permitted tools and department rules.`,
          },
        ],
        deskSlot: deptAgents.length,
      };
      set((s) => ({ agents: [...s.agents, newAgent] }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `hired ${input.name} (${input.role}) into ${get().departments.find((d) => d.id === input.departmentId)?.name ?? "department"}`,
        agentId: id,
        departmentId: input.departmentId,
        severity: "success",
      });
      get().pushToast({ title: `${input.name} Hired`, description: "Desk assigned on Office floor plan.", variant: "success" });
      return id;
    },

    approveItem: async (id, editedNotes, totpCode) => {
      const item = get().approvals.find((a) => a.id === id);
      if (!item) return { ok: false, error: "Approval not found" };

      const res = await apiRequest<{
        approval?: unknown;
        mergeResult?: { merged: boolean; repoFullName: string; prNumber: number; liveGitHubMerge: boolean } | null;
      }>(`/api/approvals/${id}`, {
        method: "POST",
        body: { action: "approve", editedNotes, totpCode },
      });

      if (!res.ok) {
        get().pushToast({
          title: `Approval Blocked (${item.id})`,
          description: res.error || "2FA verification failed.",
          variant: "destructive",
        });
        return { ok: false, error: res.error };
      }

      set((s) => ({
        approvals: s.approvals.map((a) =>
          a.id === id ? { ...a, status: "approved", editedNotes: editedNotes ?? a.editedNotes } : a
        ),
        connectors:
          id === "APR-103"
            ? s.connectors.map((c) => (c.id === "conn-jira" ? { ...c, checklistApproved: true } : c))
            : s.connectors,
        agents:
          id === "APR-103"
            ? s.agents.map((ag) => (ag.id === "ag-soren" ? { ...ag, status: "working", currentTask: "Syncing Jira sprint tickets to Pulse PRs" } : ag))
            : s.agents,
        departments:
          id === "APR-104"
            ? s.departments.map((d) => (d.id === "dept-qa" ? { ...d, tokenLimit: 1_350_000 } : d))
            : s.departments,
      }));
      pushActivity({
        type: "approval",
        actor: "Alex Morgan",
        message: res.data?.mergeResult?.merged
          ? `approved ${item.id} & merged PR #${res.data.mergeResult.prNumber} on ${res.data.mergeResult.repoFullName}`
          : `approved ${item.id}: ${item.title}${editedNotes ? " (with edits)" : ""}`,
        departmentId: item.departmentId,
        agentId: item.agentId,
        severity: "success",
      });
      pushAudit({
        actor: "Alex Morgan",
        action: item.risk === "red" ? "Approved RED item (2FA)" : "Approved action",
        target: `${item.id} — ${item.title}`,
        approvedBy: item.risk === "red" ? "Alex Morgan (2FA Verified)" : "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({
        title: res.data?.mergeResult?.merged
          ? `Approved & Merged PR #${res.data.mergeResult.prNumber}`
          : `Approved ${item.id}`,
        description: item.title,
        variant: "success",
      });
      if (res.data?.mergeResult?.merged) {
        void get().refreshWorkspaceLive();
      }
      return { ok: true };
    },

    batchApproveItems: (ids) => {
      ids.forEach((id) => {
        const item = get().approvals.find((a) => a.id === id && a.status === "pending" && a.risk !== "red");
        if (item) get().approveItem(id);
      });
    },

    rejectItem: (id, reason) => {
      const item = get().approvals.find((a) => a.id === id);
      if (!item) return;
      persistAsync(`/api/approvals/${id}`, { method: "POST", body: { action: "reject", reason } });
      set((s) => ({
        approvals: s.approvals.map((a) => (a.id === id ? { ...a, status: "rejected", rejectionReason: reason } : a)),
      }));
      pushActivity({
        type: "approval",
        actor: "Alex Morgan",
        message: `rejected ${item.id} (${reason})`,
        departmentId: item.departmentId,
        agentId: item.agentId,
        severity: "warn",
      });
      pushAudit({
        actor: "Alex Morgan",
        action: "Rejected approval",
        target: `${item.id}: ${reason}`,
        approvedBy: "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({ title: `Rejected ${item.id}`, description: reason, variant: "warning" });
    },

    askApprovalQuestion: (id, question) => {
      const item = get().approvals.find((a) => a.id === id);
      if (!item) return;
      persistAsync(`/api/approvals/${id}`, { method: "POST", body: { action: "question", question } });
      set((s) => ({
        approvals: s.approvals.map((a) => (a.id === id ? { ...a, status: "questioned", ownerQuestion: question } : a)),
      }));
      pushActivity({
        type: "question",
        actor: "Alex Morgan",
        message: `asked a clarifying question on ${item.id}: "${question}"`,
        departmentId: item.departmentId,
        agentId: item.agentId,
      });
      get().pushToast({ title: "Question Sent to Agent", description: `Agent notified on ${item.id}.` });
    },

    moveKanbanTask: (taskId, column) => {
      const task = get().kanbanTasks.find((t) => t.id === taskId);
      if (!task || task.column === column) return;
      persistAsync(`/api/projects/tasks/${taskId}`, { method: "PATCH", body: { column } });
      set((s) => ({
        kanbanTasks: s.kanbanTasks.map((t) =>
          t.id === taskId ? { ...t, column, updatedAt: new Date().toISOString() } : t
        ),
      }));
      pushActivity({
        type: "pr",
        actor: "Alex Morgan",
        message: `moved "${task.title}" to ${column.replace("_", " ")}`,
        agentId: task.assigneeAgentId,
      });
      get().pushToast({ title: "Task Moved", description: `Moved to ${column.replace("_", " ")}.` });
    },

    dispatchTaskToSandbox: async (taskId) => {
      const task = get().kanbanTasks.find((t) => t.id === taskId);
      const res = await apiRequest<{
        ok: boolean;
        jobId: string;
        branchName: string;
        transport: "bullmq_redis" | "local_async_fallback";
      }>(`/api/projects/tasks/${taskId}/dispatch`, { method: "POST" });

      if (!res.ok || !res.data) {
        get().pushToast({
          title: "Sandbox Dispatch Failed",
          description: res.error || "Could not enqueue task.",
          variant: "destructive",
        });
        return false;
      }

      set((s) => ({
        kanbanTasks: s.kanbanTasks.map((t) =>
          t.id === taskId
            ? { ...t, column: "in_progress", branchName: res.data!.branchName, updatedAt: new Date().toISOString() }
            : t
        ),
      }));
      pushActivity({
        type: "pr",
        actor: "BullMQ Worker",
        message: `dispatched "${task?.title ?? taskId}" to ephemeral sandbox (${res.data.transport}) on ${res.data.branchName}`,
        agentId: task?.assigneeAgentId,
        severity: "success",
      });
      get().pushToast({
        title: "3-Agent Pipeline Dispatched",
        description: `Running on ${res.data.branchName} via ${res.data.transport === "bullmq_redis" ? "BullMQ/Redis" : "Async Sandbox Worker"}.`,
        variant: "success",
      });
      setTimeout(() => {
        void get().refreshWorkspaceLive();
      }, 2200);
      return true;
    },

    connectGitHubApp: async (org, installationToken) => {
      const res = await apiRequest<{ ok: boolean; installation: GitHubInstallationSummary }>(
        "/api/github/install",
        { method: "POST", body: { org, installationToken: installationToken || undefined } }
      );
      if (!res.ok || !res.data?.installation) {
        get().pushToast({
          title: "GitHub App Connection Failed",
          description: res.error || "Check organization name and token.",
          variant: "destructive",
        });
        return false;
      }
      const inst = res.data.installation;
      set((s) => ({
        githubInstallation: inst,
        company: { ...s.company, githubOrg: inst.org },
        connectors: s.connectors.map((c) =>
          c.name.toLowerCase().includes("github")
            ? {
                ...c,
                connected: true,
                accountLabel: `${inst.org} (${inst.connectedRepos.length} repos)`,
                lastSync: inst.updatedAt,
                checklistApproved: true,
              }
            : c
        ),
      }));
      get().pushToast({
        title: "GitHub App Connected",
        description: `Synced ${inst.connectedRepos.length} repositories for ${inst.org}.`,
        variant: "success",
      });
      return true;
    },

    disconnectGitHubApp: async () => {
      await apiRequest("/api/github/install", { method: "DELETE" });
      set((s) => ({
        githubInstallation: null,
        connectors: s.connectors.map((c) =>
          c.name.toLowerCase().includes("github")
            ? { ...c, connected: false, lastSync: "Disconnected" }
            : c
        ),
      }));
      get().pushToast({ title: "GitHub App Disconnected", variant: "warning" });
    },

    saveDiscordConnection: async (input) => {
      const res = await apiRequest<{ ok: boolean; connection: DiscordConnectionSummary }>(
        "/api/discord/connection",
        { method: "POST", body: input }
      );
      if (!res.ok || !res.data?.connection) {
        get().pushToast({
          title: "Discord Save Failed",
          description: res.error || "Check Guild ID and server name.",
          variant: "destructive",
        });
        return false;
      }
      const conn = res.data.connection;
      set((s) => ({
        discordConnection: conn,
        company: { ...s.company, discordConnected: conn.connected, discordServer: conn.guildName },
      }));
      get().pushToast({
        title: "Discord Control Plane Saved",
        description: `Linked guild ${conn.guildName} (${conn.guildId}).`,
        variant: "success",
      });
      return true;
    },

    disconnectDiscord: async () => {
      await apiRequest("/api/discord/connection", { method: "DELETE" });
      set((s) => ({
        discordConnection: s.discordConnection ? { ...s.discordConnection, connected: false } : null,
        company: { ...s.company, discordConnected: false },
      }));
      get().pushToast({ title: "Discord Disconnected", variant: "warning" });
    },

    runHrEvaluation: async () => {
      const res = await apiRequest<{ ok: boolean; summaries: { agentName: string; score: number }[] }>(
        "/api/hr",
        { method: "POST", body: {} }
      );
      if (!res.ok) {
        get().pushToast({ title: "HR Evaluation Failed", description: res.error, variant: "destructive" });
        return;
      }
      await get().refreshWorkspaceLive();
      get().pushToast({
        title: "HR Evaluation Complete",
        description: `Scored ${res.data?.summaries.length ?? 0} agents against their 5-layer briefs.`,
        variant: "success",
      });
    },

    deleteKnowledgeDoc: async (docId) => {
      await apiRequest(`/api/knowledge/${docId}`, { method: "DELETE" });
      set((s) => ({ knowledgeDocs: s.knowledgeDocs.filter((d) => d.id !== docId) }));
      get().pushToast({ title: "Document Removed", variant: "warning" });
    },

    updateKnowledgeDoc: async (docId, title, content) => {
      await apiRequest(`/api/knowledge/${docId}`, { method: "PATCH", body: { title, content } });
      set((s) => ({
        knowledgeDocs: s.knowledgeDocs.map((d) =>
          d.id === docId
            ? { ...d, title, content, summary: content.slice(0, 120), updatedAt: new Date().toISOString() }
            : d
        ),
      }));
      get().pushToast({ title: "Document Updated", description: `"${title}" re-indexed.`, variant: "success" });
    },

    approveTraining: (trainingId) => {
      const req = get().trainingRequests.find((t) => t.id === trainingId);
      if (!req) return;
      void apiRequest<{ ok: boolean; blocked?: boolean; error?: string }>("/api/training", {
        method: "POST",
        body: { action: "approve", trainingId },
      }).then((res) => {
        if (!res.ok || res.data?.blocked) {
          get().pushToast({
            title: "Training Blocked by Golden Tasks",
            description: res.error || res.data?.error || "Regression > 10% detected.",
            variant: "destructive",
          });
          void get().refreshWorkspaceLive();
        }
      });
      const agent = get().agents.find((a) => a.id === req.agentId);
      set((s) => ({
        trainingRequests: s.trainingRequests.map((t) => (t.id === trainingId ? { ...t, status: "approved" } : t)),
        agents: s.agents.map((a) =>
          a.id === req.agentId
            ? {
                ...a,
                score: req.afterScore,
                needsTraining: false,
                status: a.status === "stuck" || a.status === "stopped" ? "working" : a.status,
                versions: [
                  {
                    version: req.versionTo,
                    date: new Date().toISOString().slice(0, 10),
                    summary: req.title,
                    score: req.afterScore,
                    active: true,
                  },
                  ...a.versions.map((v) => ({ ...v, active: false })),
                ],
              }
            : a
        ),
      }));
      pushActivity({
        type: "training",
        actor: "Alex Morgan",
        message: `approved training ${req.id} for ${agent?.name ?? req.agentId} (score ${req.beforeScore} -> ${req.afterScore})`,
        agentId: req.agentId,
        severity: "success",
      });
      get().pushToast({
        title: `Training ${req.id} Applied`,
        description: `${agent?.name ?? "Agent"} upgraded to ${req.versionTo} (Score ${req.afterScore}).`,
        variant: "success",
      });
    },

    rollbackTraining: (trainingId) => {
      const req = get().trainingRequests.find((t) => t.id === trainingId);
      if (!req) return;
      persistAsync("/api/training", { method: "POST", body: { action: "rollback", trainingId } });
      set((s) => ({
        trainingRequests: s.trainingRequests.map((t) => (t.id === trainingId ? { ...t, status: "rolled_back" } : t)),
        agents: s.agents.map((a) =>
          a.id === req.agentId
            ? {
                ...a,
                score: req.beforeScore,
                needsTraining: true,
                versions: a.versions.map((v) => ({ ...v, active: v.version === req.versionFrom })),
              }
            : a
        ),
      }));
      get().pushToast({ title: `Rolled back ${req.id}`, description: `Restored ${req.versionFrom}.`, variant: "warning" });
    },

    addKnowledgeDoc: (doc) => {
      persistAsync("/api/knowledge", { method: "POST", body: doc });
      const entry: KnowledgeDoc = {
        ...doc,
        id: makeId("kb"),
        updatedAt: new Date().toISOString(),
        sizeKb: Math.max(4, Math.round(doc.content.length / 40)),
        author: "Alex Morgan",
      };
      set((s) => ({ knowledgeDocs: [entry, ...s.knowledgeDocs] }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `uploaded Knowledge Base doc "${doc.title}"`,
        departmentId: doc.departmentId,
        severity: "success",
      });
      get().pushToast({ title: "Document Uploaded", description: `"${doc.title}" indexed for agents.`, variant: "success" });
    },

    toggleConnector: (connectorId) => {
      const conn = get().connectors.find((c) => c.id === connectorId);
      if (!conn) return;
      const next = !conn.connected;
      set((s) => ({
        connectors: s.connectors.map((c) =>
          c.id === connectorId
            ? {
                ...c,
                connected: next,
                lastSync: next ? new Date().toISOString() : "Disconnected",
                accountLabel: next && c.accountLabel === "Not connected" ? `${s.company.githubOrg} workspace` : c.accountLabel,
              }
            : c
        ),
        company: connectorId === "conn-discord" ? { ...s.company, discordConnected: next } : s.company,
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `${next ? "connected" : "disconnected"} ${conn.name} integration`,
        severity: next ? "success" : "warn",
      });
      get().pushToast({
        title: `${conn.name} ${next ? "Connected" : "Disconnected"}`,
        variant: next ? "success" : "warning",
      });
    },

    approveConnectorChecklist: (connectorId) => {
      const conn = get().connectors.find((c) => c.id === connectorId);
      if (!conn) return;
      set((s) => ({
        connectors: s.connectors.map((c) => (c.id === connectorId ? { ...c, checklistApproved: true } : c)),
      }));
      get().pushToast({
        title: "Access Checklist Approved",
        description: `${conn.name} least-privilege permissions verified.`,
        variant: "success",
      });
    },

    updateAIProviderAuth: (providerId, authMethod, data) => {
      persistAsync("/api/providers", {
        method: "POST",
        body: {
          provider: providerId,
          authMethod,
          rawApiKey: data.apiKeyMasked,
          apiKeyMasked: data.apiKeyMasked,
          accountEmail: data.accountEmail,
          subscriptionPlan: data.subscriptionPlan,
        },
      });
      set((s) => ({
        aiConnections: s.aiConnections.map((c) =>
          c.providerId === providerId
            ? {
                ...c,
                authMethod,
                status: "connected",
                apiKeyMasked: data.apiKeyMasked ?? c.apiKeyMasked,
                accountEmail: data.accountEmail ?? c.accountEmail,
                subscriptionPlan: data.subscriptionPlan ?? c.subscriptionPlan,
                connectedAt: new Date().toISOString(),
                expiresAt: authMethod === "cli_oauth" ? new Date(Date.now() + 90 * 86400000).toISOString() : "Active Key (Permanent)",
                lastUsed: "Just now",
              }
            : c
        ),
      }));
      const conn = get().aiConnections.find((c) => c.providerId === providerId);
      const provName = conn?.name ?? providerId;
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `configured ${provName} auth method -> ${authMethod === "cli_oauth" ? "CLI Subscription Session" : "API Key (BYOK)"}`,
        severity: "success",
      });
      pushAudit({
        actor: "Alex Morgan",
        action: `Update AI Auth: ${provName} -> ${authMethod}`,
        target: provName,
        approvedBy: "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({
        title: `${provName} Connected`,
        description: authMethod === "cli_oauth" ? "CLI Subscription OAuth session verified." : "API Key tested & encrypted in vault.",
        variant: "success",
      });
    },

    refreshCLISession: (providerId) => {
      persistAsync(`/api/providers/${providerId}`, { method: "PATCH", body: { action: "refresh_cli" } });
      set((s) => ({
        aiConnections: s.aiConnections.map((c) =>
          c.providerId === providerId
            ? {
                ...c,
                status: "connected",
                expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
                lastUsed: "Refreshed just now",
              }
            : c
        ),
      }));
      const conn = get().aiConnections.find((c) => c.providerId === providerId);
      const provName = conn?.name ?? providerId;
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `refreshed 90-day sandbox CLI session for ${provName}`,
        severity: "success",
      });
      get().pushToast({
        title: `${provName} Session Refreshed`,
        description: "CLI OAuth session token renewed for 90 days in cloud sandbox.",
        variant: "success",
      });
    },

    disconnectAIProvider: (providerId) => {
      persistAsync(`/api/providers/${providerId}`, { method: "DELETE" });
      set((s) => ({
        aiConnections: s.aiConnections.map((c) =>
          c.providerId === providerId
            ? {
                ...c,
                status: "disconnected",
                lastUsed: "Disconnected",
              }
            : c
        ),
      }));
      const conn = get().aiConnections.find((c) => c.providerId === providerId);
      const provName = conn?.name ?? providerId;
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `disconnected ${provName} credentials`,
        severity: "warn",
      });
      get().pushToast({
        title: `${provName} Disconnected`,
        variant: "warning",
      });
    },

    updateAgentCredentialSource: (agentId, credentialSource) => {
      const target = get().agents.find((a) => a.id === agentId);
      if (!target) return;
      persistAsync(`/api/agents/${agentId}`, { method: "PATCH", body: { credentialSource } });
      set((s) => ({
        agents: s.agents.map((a) => (a.id === agentId ? { ...a, credentialSource } : a)),
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `updated ${target.name}'s credential source to ${credentialSource.toUpperCase()}`,
        agentId,
        departmentId: target.departmentId,
      });
      get().pushToast({
        title: "Credential Source Updated",
        description: `${target.name} routed to ${
          credentialSource === "cli_session"
            ? "CLI Subscription Session"
            : credentialSource === "api_key"
            ? "Direct API Key"
            : "Workspace Default"
        }.`,
        variant: "success",
      });
    },

    resolveAlert: (alertId) => {
      persistAsync(`/api/alerts/${alertId}`, { method: "PATCH" });
      set((s) => ({
        alerts: s.alerts.map((a) => (a.id === alertId ? { ...a, resolved: true } : a)),
      }));
      get().pushToast({ title: "Alert Resolved", variant: "success" });
    },

    answerQuestion: (questionId, answer) => {
      const q = get().questions.find((item) => item.id === questionId);
      if (!q) return;
      persistAsync(`/api/questions/${questionId}`, { method: "POST", body: { answer } });
      const agent = get().agents.find((a) => a.id === q.agentId);
      set((s) => ({
        questions: s.questions.map((item) =>
          item.id === questionId
            ? { ...item, status: "answered", answer, answeredAt: new Date().toISOString() }
            : item
        ),
        agents:
          q.agentId === "ag-rhea"
            ? s.agents.map((a) =>
                a.id === "ag-rhea" ? { ...a, status: "working", currentTask: "Executing approved preview volume pruning policy" } : a
              )
            : s.agents,
      }));
      pushActivity({
        type: "question",
        actor: "Alex Morgan",
        message: `answered ${agent?.name ?? "agent"}'s question (${questionId}) — agent unblocked`,
        agentId: q.agentId,
        severity: "success",
      });
      get().pushToast({ title: "Answer Sent", description: `${agent?.name ?? "Agent"} resumed work.`, variant: "success" });
    },

    updateCompanyProfile: (companyName) => {
      const trimmed = companyName.trim();
      if (!trimmed) return;
      persistAsync("/api/workspace", { method: "PATCH", body: { name: trimmed } });
      set((s) => ({
        company: { ...s.company, name: trimmed },
      }));
      pushAudit({
        actor: "Alex Morgan",
        action: "Updated company profile",
        target: trimmed,
        approvedBy: "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({ title: "Profile Saved", description: `Workspace name updated to ${trimmed}.`, variant: "success" });
    },

    updateNotificationSetting: (key, channel, value) => {
      persistAsync("/api/settings", { method: "PATCH", body: { key, channel, value } });
      set((s) => ({
        notificationSettings: {
          ...s.notificationSettings,
          [key]: { ...s.notificationSettings[key], [channel]: value },
        },
      }));
      get().pushToast({ title: "Notification Preference Saved" });
    },

    inviteTeamMember: (name, email, role) => {
      persistAsync("/api/settings", { method: "POST", body: { name, email, role } });
      set((s) => ({
        teamMembers: [
          ...s.teamMembers,
          { id: makeId("tm"), name, email, role, twoFactorEnabled: false, lastActive: "Invited just now" },
        ],
      }));
      pushAudit({
        actor: "Alex Morgan",
        action: `Invited team member (${role})`,
        target: email,
        approvedBy: "Alex Morgan (Owner)",
        channel: "Dashboard",
      });
      get().pushToast({ title: "Invitation Sent", description: `${name} invited as ${role}.`, variant: "success" });
    },

    applyOnboarding: ({ companyName, githubOrg, provider, apiKeyMasked, template, configuredConnections }) => {
      persistAsync("/api/onboarding", { method: "POST", body: { companyName, githubOrg, template } });
      if (configuredConnections?.length) {
        configuredConnections.forEach((c) => {
          persistAsync("/api/providers", {
            method: "POST",
            body: {
              provider: c.providerId,
              authMethod: c.authMethod,
              apiKeyMasked: c.apiKeyMasked,
              accountEmail: c.accountEmail,
              subscriptionPlan: c.subscriptionPlan,
            },
          });
        });
      }
      const tpl = ONBOARDING_TEMPLATES[template];
      const base = getInitialMockWorkspace();

      // Pre-create departments and remap agents cleanly when Web Agency or App Studio is chosen
      let nextDepartments = base.departments;
      let nextAgents = base.agents;

      if (template !== "Startup") {
        const roomColors = ["emerald", "violet", "amber", "cyan"];
        nextDepartments = tpl.departments.map((d, idx) => ({
          ...base.departments[idx % base.departments.length],
          id: `dept-tpl-${idx + 1}`,
          name: d.name,
          purpose: d.purpose,
          health: idx === tpl.departments.length - 1 ? "yellow" : "green",
          roomColor: roomColors[idx % roomColors.length],
        }));

        nextAgents = base.agents.slice(0, tpl.agentsCount).map((ag, idx) => {
          const targetDept = nextDepartments[idx % nextDepartments.length];
          return {
            ...ag,
            departmentId: targetDept.id,
            deskSlot: Math.floor(idx / nextDepartments.length),
          };
        });
      }

      set((s) => ({
        company: {
          ...s.company,
          name: companyName || s.company.name,
          githubOrg: githubOrg || s.company.githubOrg,
          template,
        },
        departments: nextDepartments,
        agents: nextAgents,
        aiConnections: configuredConnections ?? s.aiConnections,
        apiKeys: provider
          ? [
              { provider, masked: apiKeyMasked || "sk-••••••••••••••NEW1", status: "Active", lastUsed: "Just added" },
              ...s.apiKeys.filter((k) => k.provider !== provider),
            ]
          : s.apiKeys,
      }));
      pushActivity({
        type: "agent_state",
        actor: "Alex Morgan",
        message: `launched "${companyName}" with ${nextDepartments.length} departments and ${nextAgents.length} agents (${template} template)`,
        severity: "success",
      });
      get().pushToast({
        title: `${companyName} Office Ready!`,
        description: `Pre-created ${nextDepartments.length} departments & ${nextAgents.length} agents from ${template}.`,
        variant: "success",
      });
    },
  };
});
