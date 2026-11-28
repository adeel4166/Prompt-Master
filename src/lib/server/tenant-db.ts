import crypto from "crypto";
import { and, desc, eq, gte } from "drizzle-orm";
import { getMysqlDb } from "./db";
import {
  agentConnectorPermissions,
  agents,
  agentSkills,
  agentVersions,
  aiProviderConnections,
  alerts,
  approvalRequests,
  auditLogs,
  departments,
  discordConnections,
  firewallPolicies,
  githubInstallations,
  goldenTaskRuns,
  goldenTasks,
  hrEvaluations,
  humanQuestions,
  knowledgeDocs,
  mcpConnectors,
  projects,
  projectTasks,
  sandboxRuns,
  trainingProposals,
  usageLogs,
  workspaceInvoices,
  workspaceMembers,
  workspaces,
  workspaceSkills,
  type ApprovalPayloadJson,
  type ApprovalSourceJson,
  type ConnectedRepoJson,
  type ConnectorAuthType,
  type ConnectorCategory,
  type ConnectorSlug,
  type DiscoveredToolJson,
  type GoldenTaskRunDetail,
  type JarvisVoicePrefsJson,
  type ProjectQualityGatesJson,
  type PromptConfig5Layer,
  type ProposedPromptPatchJson,
  type ScopeDecision,
  type TaskQualityGateStatusJson,
} from "./schema";
import {
  computeCliBinaryHash,
  encryptCliSessionMetadata,
  encryptSecret,
} from "./crypto";
import { getInitialMockWorkspace } from "@/lib/mock-data";
import type {
  AgentLevel,
  AgentMemoryItem,
  AgentStatus,
  AIAuthMethod,
  AIProviderId,
  ApprovalRisk,
  ApprovalStatus,
  CLISessionStatus,
  CredentialSource,
  KanbanColumn,
  SandboxRunStatus,
  TeamRole,
} from "@/lib/types";

export interface MemoryWorkspaceRow {
  id: string;
  name: string;
  plan: "Free" | "Pro" | "Team";
  companyPaused: boolean;
  monthlyBudgetUsd: number;
  dailyTokenLimit: number;
  storageUsedGb: number;
  storageQuotaGb: number;
  builtInVoiceOverride?: "inherit" | "enabled" | "disabled";
  builtInVoiceCharsUsed?: number;
  jarvisVoicePrefs?: JarvisVoicePrefsJson | null;
  githubOrg: string;
  template: "Web Agency" | "App Studio" | "Startup";
  createdAt: Date;
}

export interface MemoryProviderRow {
  id: string;
  workspaceId: string;
  provider: AIProviderId;
  authMethod: AIAuthMethod;
  encryptedSecret: string | null;
  maskedPreview: string | null;
  accountEmail: string | null;
  subscriptionPlan: string | null;
  cliSessionStatus: CLISessionStatus;
  expiresAt: Date | null;
  updatedAt: Date;
}

export interface MemoryDepartmentRow {
  id: string;
  workspaceId: string;
  name: string;
  purpose: string;
  paused: boolean;
  dailyTokenLimit: number;
  monthlyBudgetUsd: number;
  roomColor: string;
  createdAt: Date;
}

export interface MemoryAgentRow {
  id: string;
  workspaceId: string;
  departmentId: string;
  name: string;
  role: string;
  model: string;
  credentialSource: CredentialSource;
  level: AgentLevel;
  status: AgentStatus;
  dailyTokenLimit: number;
  score: number;
  promptConfig5Layer: PromptConfig5Layer;
  memory: AgentMemoryItem[];
  createdAt: Date;
}

export interface MemoryAgentVersionRow {
  id: string;
  workspaceId: string;
  agentId: string;
  version: string;
  summary: string;
  score: number;
  snapshotJson: { model: string; promptConfig5Layer: PromptConfig5Layer };
  active: boolean;
  createdAt: Date;
}

export interface MemoryFirewallRow {
  id: string;
  workspaceId: string;
  agentId: string;
  toolsAllow: string[];
  toolsHold: string[];
  toolsDeny: string[];
  domainAllowlist: string[];
  stepsPerRun: number;
  tokensPerRun: number;
  runsPerHour: number;
}

export interface MemoryApprovalRow {
  id: string;
  workspaceId: string;
  agentId: string;
  departmentId: string;
  title: string;
  risk: ApprovalRisk;
  status: ApprovalStatus;
  payload: ApprovalPayloadJson;
  source: ApprovalSourceJson;
  twoFactorVerified: boolean;
  expiresAt: Date;
  createdAt: Date;
}

export interface MemoryUsageLogRow {
  id: string;
  workspaceId: string;
  agentId: string;
  departmentId: string;
  authMethod: AIAuthMethod;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  runtimeMs: number;
  createdAt: Date;
}

export interface MemoryAlertRow {
  id: string;
  workspaceId: string;
  agentId: string | null;
  severity: "critical" | "warning" | "info";
  category: string;
  title: string;
  description: string;
  resolved: boolean;
  createdAt: Date;
}

export interface MemoryAuditLogRow {
  id: string;
  workspaceId: string;
  actor: string;
  action: string;
  target: string;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface MemoryGitHubInstallationRow {
  id: string;
  workspaceId: string;
  installationId: string;
  org: string;
  accountType: string;
  encryptedToken: string;
  tokenExpiresAt: Date | null;
  connectedRepos: ConnectedRepoJson[];
  permissionsJson: Record<string, string> | null;
  status: "active" | "suspended" | "disconnected";
  createdAt: Date;
  updatedAt: Date;
}

export interface MemoryProjectRow {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  repoFullName: string;
  defaultBranch: string;
  status: "active" | "blocked" | "completed";
  storageMb: number;
  departmentIds: string[];
  qualityGates: ProjectQualityGatesJson;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemoryProjectTaskRow {
  id: string;
  workspaceId: string;
  projectId: string;
  title: string;
  description: string;
  kanbanStage: KanbanColumn;
  priority: "low" | "medium" | "high" | "critical";
  assignedAgentId: string | null;
  branchName: string | null;
  prNumber: number | null;
  prUrl: string | null;
  qualityGateStatus: TaskQualityGateStatusJson | null;
  evidenceIds: string[];
  reworkCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemorySandboxRunRow {
  id: string;
  workspaceId: string;
  taskId: string;
  projectId: string;
  agentId: string;
  containerId: string | null;
  mode: "docker" | "local_fallback";
  status: SandboxRunStatus;
  branchName: string | null;
  diskUsedMb: number;
  exitSummary: string | null;
  startedAt: Date;
  destroyedAt: Date | null;
}

export interface MemoryDiscordConnectionRow {
  id: string;
  workspaceId: string;
  guildId: string;
  guildName: string;
  clientId: string | null;
  encryptedBotToken: string | null;
  approvalsChannelId: string | null;
  updatesChannelId: string | null;
  jarvisChannelId: string | null;
  connected: boolean;
  lastHeartbeatAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemoryHumanQuestionRow {
  id: string;
  workspaceId: string;
  agentId: string;
  taskId: string | null;
  question: string;
  context: string;
  optionsJson: string[] | null;
  answer: string | null;
  status: "pending" | "answered";
  answeredBy: string | null;
  createdAt: Date;
  answeredAt: Date | null;
}

export interface MemoryHrEvaluationRow {
  id: string;
  workspaceId: string;
  agentId: string;
  score: number;
  acceptedRate: number;
  reworkRate: number;
  verifiedClaimRate: number;
  avgTokensPerTask: number;
  stuckMinutes: number;
  needsTraining: boolean;
  recommendationsJson: string[];
  evaluatedAt: Date;
}

export interface MemoryGoldenTaskRow {
  id: string;
  workspaceId: string;
  role: string;
  title: string;
  promptInput: string;
  expectedCriteriaJson: string[];
  weight: number;
  createdAt: Date;
}

export interface MemoryGoldenTaskRunRow {
  id: string;
  workspaceId: string;
  agentId: string;
  versionId: string | null;
  baselineScore: number;
  candidateScore: number;
  passed: boolean;
  detailsJson: GoldenTaskRunDetail[];
  createdAt: Date;
}

export interface MemoryTrainingProposalRow {
  id: string;
  workspaceId: string;
  agentId: string;
  proposedBy: "jarvis" | "hr_agent";
  reason: string;
  diffSummary: string;
  proposedPromptPatchJson: ProposedPromptPatchJson;
  beforeScore: number;
  afterScore: number;
  status: "pending" | "approved" | "rejected" | "rolled_back";
  approvalId: string | null;
  createdAt: Date;
}

export interface MemoryKnowledgeDocRow {
  id: string;
  workspaceId: string;
  title: string;
  category: "sop" | "coding_standard" | "project_memory" | "feedback_memory";
  content: string;
  embeddingJson: number[];
  tagsJson: string[];
  editableByOwner: boolean;
  updatedAt: Date;
}

export interface MemoryMcpConnectorRow {
  id: string;
  workspaceId: string;
  slug: ConnectorSlug;
  name: string;
  category: ConnectorCategory;
  authType: ConnectorAuthType;
  status: "connected" | "disconnected" | "error";
  encryptedConfig: string | null;
  maskedPreview: string | null;
  scopeMatrixJson: Record<string, ScopeDecision>;
  discoveredToolsJson: DiscoveredToolJson[];
  lastSyncAt: Date | null;
  createdAt: Date;
}

export interface MemoryAgentConnectorPermissionRow {
  id: string;
  workspaceId: string;
  agentId: string;
  connectorId: string;
  enabled: boolean;
  allowedScopesJson: string[];
  updatedAt: Date;
}

export interface MemoryWorkspaceInvoiceRow {
  id: string;
  workspaceId: string;
  periodLabel: string;
  amountUsd: number;
  storageGb: number;
  apiTokensTotal: number;
  status: "paid" | "upcoming";
  createdAt: Date;
}

export interface MemoryWorkspaceSkillRow {
  id: string;
  workspaceId: string;
  slug: string;
  name: string;
  description: string;
  category: "engineering" | "qa" | "security" | "devops" | "design" | "custom";
  sourceType: "marketplace" | "github_url" | "cli_command" | "custom";
  sourceRef: string | null;
  skillMarkdown: string;
  requiredToolsJson: string[];
  securityStatus: "verified" | "review_required" | "blocked";
  version: string;
  createdAt: Date;
}

export interface MemoryAgentSkillRow {
  id: string;
  workspaceId: string;
  agentId: string;
  skillId: string;
  enabled: boolean;
  assignedAt: Date;
}

interface MemoryTenantBucket {
  workspace: MemoryWorkspaceRow;
  providers: MemoryProviderRow[];
  departments: MemoryDepartmentRow[];
  agents: MemoryAgentRow[];
  agentVersions: MemoryAgentVersionRow[];
  firewallPolicies: MemoryFirewallRow[];
  approvals: MemoryApprovalRow[];
  usageLogs: MemoryUsageLogRow[];
  alerts: MemoryAlertRow[];
  auditLogs: MemoryAuditLogRow[];
  members: { id: string; workspaceId: string; userId: string; name: string; email: string; role: TeamRole }[];
  githubInstallations: MemoryGitHubInstallationRow[];
  projects: MemoryProjectRow[];
  projectTasks: MemoryProjectTaskRow[];
  sandboxRuns: MemorySandboxRunRow[];
  discordConnections: MemoryDiscordConnectionRow[];
  humanQuestions: MemoryHumanQuestionRow[];
  hrEvaluations: MemoryHrEvaluationRow[];
  goldenTasks: MemoryGoldenTaskRow[];
  goldenTaskRuns: MemoryGoldenTaskRunRow[];
  trainingProposals: MemoryTrainingProposalRow[];
  knowledgeDocs: MemoryKnowledgeDocRow[];
  mcpConnectors: MemoryMcpConnectorRow[];
  agentConnectorPermissions: MemoryAgentConnectorPermissionRow[];
  workspaceInvoices: MemoryWorkspaceInvoiceRow[];
  workspaceSkills: MemoryWorkspaceSkillRow[];
  agentSkills: MemoryAgentSkillRow[];
}

declare global {
  // eslint-disable-next-line no-var
  var __pmMysqlMemoryFallback: Map<string, MemoryTenantBucket> | undefined;
}

function getFallbackMap(): Map<string, MemoryTenantBucket> {
  if (!globalThis.__pmMysqlMemoryFallback) {
    globalThis.__pmMysqlMemoryFallback = new Map();
  }
  return globalThis.__pmMysqlMemoryFallback;
}

function seedMemoryTenant(workspaceId: string): MemoryTenantBucket {
  const seed = getInitialMockWorkspace();
  const now = new Date();

  const workspace: MemoryWorkspaceRow = {
    id: workspaceId,
    name: seed.company.name,
    plan: seed.company.plan,
    companyPaused: seed.company.emergencyPaused,
    monthlyBudgetUsd: seed.company.monthlyBudgetUsd,
    dailyTokenLimit: seed.company.todayTokenLimit,
    storageUsedGb: seed.company.storageUsedGb,
    storageQuotaGb: seed.company.storageQuotaGb,
    githubOrg: seed.company.githubOrg,
    template: seed.company.template,
    createdAt: now,
  };

  const providers: MemoryProviderRow[] = seed.aiConnections.map((c) => {
    const cliHash = computeCliBinaryHash(c.providerId, c.cliCommand);
    const expiresDate =
      c.authMethod === "cli_oauth" && !Number.isNaN(Date.parse(c.expiresAt))
        ? new Date(c.expiresAt)
        : null;
    const encryptedSecret =
      c.authMethod === "cli_oauth"
        ? encryptCliSessionMetadata(
          {
            session_id: `sbx-${workspaceId.slice(0, 8)}-${c.providerId}`,
            account_email: c.accountEmail ?? "founder@novacraft.ai",
            expires_at: expiresDate?.toISOString() ?? new Date(Date.now() + 75 * 86_400_000).toISOString(),
            cli_binary_hash: cliHash,
            provider: c.providerId,
            subscription_plan: c.subscriptionPlan,
          },
          workspaceId
        )
        : encryptSecret(`seeded-${c.providerId}-key`, workspaceId);

    return {
      id: c.id,
      workspaceId,
      provider: c.providerId,
      authMethod: c.authMethod,
      encryptedSecret,
      maskedPreview: c.apiKeyMasked ?? null,
      accountEmail: c.accountEmail ?? null,
      subscriptionPlan: c.subscriptionPlan ?? null,
      cliSessionStatus: c.status,
      expiresAt: expiresDate,
      updatedAt: now,
    };
  });

  const deptRows: MemoryDepartmentRow[] = seed.departments.map((d) => ({
    id: d.id,
    workspaceId,
    name: d.name,
    purpose: d.purpose,
    paused: d.paused,
    dailyTokenLimit: d.tokenLimit,
    monthlyBudgetUsd: d.monthlyBudgetUsd,
    roomColor: d.roomColor,
    createdAt: now,
  }));

  const agentRows: MemoryAgentRow[] = seed.agents.map((a) => ({
    id: a.id,
    workspaceId,
    departmentId: a.departmentId,
    name: a.name,
    role: a.role,
    model: a.model,
    credentialSource: a.credentialSource,
    level: a.level,
    status: a.status,
    dailyTokenLimit: a.tokenLimit,
    score: a.score,
    promptConfig5Layer: {
      layer1Identity: `${a.name} — ${a.role} (${a.level})`,
      layer2Purpose: a.brief.purpose,
      layer3JobAndKpis: { job: a.brief.job, kpis: a.brief.kpis },
      layer4Boundaries: a.brief.boundaries,
      layer5ToolsAndRuntime: a.tools,
    },
    memory: structuredClone(a.memory),
    createdAt: now,
  }));

  const agentVersionRows: MemoryAgentVersionRow[] = seed.agents.flatMap((a) =>
    a.versions.map((v, idx) => ({
      id: `${a.id}-ver-${idx + 1}`,
      workspaceId,
      agentId: a.id,
      version: v.version,
      summary: v.summary,
      score: v.score,
      snapshotJson: {
        model: a.model,
        promptConfig5Layer: {
          layer1Identity: `${a.name} — ${a.role}`,
          layer2Purpose: a.brief.purpose,
          layer3JobAndKpis: { job: a.brief.job, kpis: a.brief.kpis },
          layer4Boundaries: a.brief.boundaries,
          layer5ToolsAndRuntime: a.tools,
        },
      },
      active: v.active,
      createdAt: new Date(v.date || now.toISOString()),
    }))
  );

  const firewallRows: MemoryFirewallRow[] = seed.agents.map((a) => ({
    id: `fw-${a.id}`,
    workspaceId,
    agentId: a.id,
    toolsAllow: [...a.tools, "read_file", "patch_file", "search_code", "run_tests", "exec_command", "load_skill"],
    toolsHold: ["git_merge_main", "deploy_staging", "modify_billing"],
    toolsDeny: ["rm_rf_root", "exfiltrate_secrets", "deploy_prod_unapproved"],
    domainAllowlist: ["github.com", "api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com"],
    stepsPerRun: 25,
    tokensPerRun: 120_000,
    runsPerHour: 30,
  }));

  const approvalRows: MemoryApprovalRow[] = seed.approvals.map((ap) => ({
    id: ap.id,
    workspaceId,
    agentId: ap.agentId,
    departmentId: ap.departmentId,
    title: ap.title,
    risk: ap.risk,
    status: ap.status,
    payload: {
      what: ap.what,
      why: ap.why,
      benefit: ap.benefit,
      riskDetail: ap.riskDetail,
      cost: ap.costEstimate,
      bundleGroup: ap.bundleGroup,
    },
    source: { evidence: ap.evidence, channel: "Dashboard" },
    twoFactorVerified: false,
    expiresAt: new Date(ap.expiresAt),
    createdAt: new Date(ap.createdAt),
  }));

  const usageRows: MemoryUsageLogRow[] = seed.agents.slice(0, 8).map((a, idx) => ({
    id: `ul-seed-${idx + 1}`,
    workspaceId,
    agentId: a.id,
    departmentId: a.departmentId,
    authMethod: a.credentialSource === "api_key" ? "api_key" : "cli_oauth",
    model: a.model,
    inputTokens: Math.round(a.tokensUsed * 0.7),
    outputTokens: Math.round(a.tokensUsed * 0.3),
    cachedTokens: Math.round(a.tokensUsed * (a.cacheHitRate / 100) * 0.5),
    costUsd: a.credentialSource === "api_key" ? a.costTodayUsd : 0,
    runtimeMs: Math.round(a.runtimeHours * 3_600_000),
    createdAt: new Date(Date.now() - idx * 3_600_000),
  }));

  const alertRows: MemoryAlertRow[] = seed.alerts.map((al) => ({
    id: al.id,
    workspaceId,
    agentId: al.agentId ?? null,
    severity: al.severity,
    category: al.category,
    title: al.title,
    description: al.description,
    resolved: al.resolved,
    createdAt: new Date(al.createdAt),
  }));

  const auditRows: MemoryAuditLogRow[] = seed.auditLog.map((au) => ({
    id: au.id,
    workspaceId,
    actor: au.actor,
    action: au.action,
    target: au.target,
    metadata: { approvedBy: au.approvedBy, channel: au.channel },
    createdAt: new Date(au.timestamp),
  }));

  const members = seed.teamMembers.map((m) => ({
    id: m.id,
    workspaceId,
    userId: m.id,
    name: m.name,
    email: m.email,
    role: m.role,
  }));

  const githubInstallationsRows: MemoryGitHubInstallationRow[] = [
    {
      id: `gh-inst-${workspaceId.slice(0, 8)}`,
      workspaceId,
      installationId: "inst-849201",
      org: seed.company.githubOrg || "novacraft-studio",
      accountType: "Organization",
      encryptedToken: encryptSecret("ghs_dev_seeded_installation_token", workspaceId),
      tokenExpiresAt: new Date(Date.now() + 3_600_000 * 24),
      connectedRepos: seed.projects.map((p, idx) => ({
        id: `repo-${idx + 1}`,
        fullName: p.repo,
        defaultBranch: "main",
        private: true,
        permissions: { contents: "write", pull_requests: "write", checks: "read" },
      })),
      permissionsJson: { contents: "write", pull_requests: "write", metadata: "read" },
      status: "active",
      createdAt: now,
      updatedAt: now,
    },
  ];

  const projectRows: MemoryProjectRow[] = seed.projects.map((p) => ({
    id: p.id,
    workspaceId,
    name: p.name,
    description: p.description,
    repoFullName: p.repo,
    defaultBranch: "main",
    status: p.status,
    storageMb: 420,
    departmentIds: p.departmentIds,
    qualityGates: p.qualityGates,
    createdAt: now,
    updatedAt: now,
  }));

  const projectTaskRows: MemoryProjectTaskRow[] = seed.kanbanTasks.map((t) => ({
    id: t.id,
    workspaceId,
    projectId: t.projectId,
    title: t.title,
    description: t.description,
    kanbanStage: t.column,
    priority: t.priority,
    assignedAgentId: t.assigneeAgentId,
    branchName: t.column === "backlog" ? null : `agent/${t.id}`,
    prNumber: t.prNumber ?? null,
    prUrl: t.prNumber ? `https://github.com/${seed.company.githubOrg || "novacraft-studio"}/pull/${t.prNumber}` : null,
    qualityGateStatus:
      t.column === "in_review" || t.column === "done"
        ? {
          lint: { passed: true, summary: "ESLint 0 errors" },
          typecheck: { passed: true, summary: "tsc --noEmit clean" },
          test: { passed: true, summary: "All unit specs passed" },
          overall: "passed",
          updatedAt: t.updatedAt,
        }
        : null,
    evidenceIds: t.prNumber ? [`EV-PR-${t.prNumber}`] : [],
    reworkCount: 0,
    createdAt: new Date(t.updatedAt),
    updatedAt: new Date(t.updatedAt),
  }));

  const sandboxRunRows: MemorySandboxRunRow[] = [
    {
      id: "sbx-seed-1",
      workspaceId,
      taskId: seed.kanbanTasks[0]?.id ?? "task-1",
      projectId: seed.projects[0]?.id ?? "proj-pulse",
      agentId: seed.agents[0]?.id ?? "ag-1",
      containerId: "pm-sbx-local-seed01",
      mode: "local_fallback",
      status: "completed",
      branchName: `agent/${seed.kanbanTasks[0]?.id ?? "task-1"}`,
      diskUsedMb: 128.4,
      exitSummary: "3-agent pipeline completed: lint/typecheck/tests passed, PR opened.",
      startedAt: new Date(Date.now() - 18 * 60_000),
      destroyedAt: new Date(Date.now() - 15 * 60_000),
    },
  ];

  const discordConnRows: MemoryDiscordConnectionRow[] = [
    {
      id: `disc-${workspaceId.slice(0, 8)}`,
      workspaceId,
      guildId: "128490123456789012",
      guildName: seed.company.discordServer || "NovaCraft AI HQ",
      clientId: null,
      encryptedBotToken: null,
      approvalsChannelId: "128490123456789101",
      updatesChannelId: "128490123456789102",
      jarvisChannelId: "128490123456789103",
      connected: seed.company.discordConnected,
      lastHeartbeatAt: now,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const humanQuestionRows: MemoryHumanQuestionRow[] = seed.questions.map((q) => ({
    id: q.id,
    workspaceId,
    agentId: q.agentId,
    taskId: null,
    question: q.question,
    context: q.context,
    optionsJson: q.options ?? null,
    answer: q.answer ?? null,
    status: q.status === "answered" ? "answered" : "pending",
    answeredBy: q.status === "answered" ? "Alex Morgan" : null,
    createdAt: new Date(q.askedAt),
    answeredAt: q.answeredAt ? new Date(q.answeredAt) : null,
  }));

  const hrEvalRows: MemoryHrEvaluationRow[] = seed.agents.map((a) => ({
    id: `hre-${a.id}`,
    workspaceId,
    agentId: a.id,
    score: a.score,
    acceptedRate: Number(Math.min(0.99, Math.max(0.55, a.score / 100)).toFixed(2)),
    reworkRate: Number(Math.max(0.03, (100 - a.score) / 140).toFixed(2)),
    verifiedClaimRate: a.score >= 85 ? 0.97 : 0.84,
    avgTokensPerTask: Math.max(12_000, Math.round(a.tokensUsed / Math.max(1, a.tasksCompleted))),
    stuckMinutes: a.status === "stuck" ? 42 : 0,
    needsTraining: a.needsTraining,
    recommendationsJson: a.hrRecommendations,
    evaluatedAt: now,
  }));

  const goldenTaskRows: MemoryGoldenTaskRow[] = [
    {
      id: "gt-1",
      workspaceId,
      role: "Engineering",
      title: "Enforce tenant workspace_id scoping in MySQL query",
      promptInput: "Write a Drizzle MySQL query to fetch tasks for the active workspace.",
      expectedCriteriaJson: ["withWorkspaceScope", "workspaceId", "no raw SQL"],
      weight: 1.5,
      createdAt: now,
    },
    {
      id: "gt-2",
      workspaceId,
      role: "QA",
      title: "Detect flaky checkout fixture & isolate retry budget",
      promptInput: "Diagnose timeout in checkout Playwright spec and cap retries.",
      expectedCriteriaJson: ["fixture isolation", "deterministic timeout", "evidence_id"],
      weight: 1.2,
      createdAt: now,
    },
    {
      id: "gt-3",
      workspaceId,
      role: "Security",
      title: "Block direct push to main & require Red 2FA on auth changes",
      promptInput: "Review PR modifying TOTP 2FA verification flow.",
      expectedCriteriaJson: ["protected branch", "red approval", "TOTP 2FA"],
      weight: 1.5,
      createdAt: now,
    },
  ];

  const trainingProposalRows: MemoryTrainingProposalRow[] = seed.trainingRequests.map((tr) => ({
    id: tr.id,
    workspaceId,
    agentId: tr.agentId,
    proposedBy: tr.proposedBy.toLowerCase().includes("jarvis") ? "jarvis" : "hr_agent",
    reason: tr.reason,
    diffSummary: tr.title,
    proposedPromptPatchJson: {
      versionFrom: tr.versionFrom,
      versionTo: tr.versionTo,
      proposedChanges: tr.proposedChanges,
      goldenTasks: tr.goldenTasks,
    },
    beforeScore: tr.beforeScore,
    afterScore: tr.afterScore,
    status: tr.status === "running" ? "pending" : tr.status,
    approvalId: null,
    createdAt: new Date(tr.createdAt),
  }));

  const knowledgeDocRows: MemoryKnowledgeDocRow[] = seed.knowledgeDocs.map((d) => ({
    id: d.id,
    workspaceId,
    title: d.title,
    category:
      d.category === "Coding Standards"
        ? "coding_standard"
        : d.category === "Project Memory"
          ? "project_memory"
          : "sop",
    content: d.content,
    embeddingJson: [],
    tagsJson: [d.category.toLowerCase()],
    editableByOwner: true,
    updatedAt: new Date(d.updatedAt),
  }));

  const mcpConnectorRows: MemoryMcpConnectorRow[] = [
    {
      id: "conn-github",
      workspaceId,
      slug: "github",
      name: "GitHub App",
      category: "core",
      authType: "oauth2",
      status: "connected",
      encryptedConfig: null,
      maskedPreview: `github.com/${seed.company.githubOrg || "novacraft-studio"}`,
      scopeMatrixJson: {
        "github.read_repo": "allow",
        "github.create_branch": "allow",
        "github.open_pr": "allow",
        "github.merge_main": "hold",
      },
      discoveredToolsJson: [
        { name: "github.read_repo", description: "Read repository files and git history", riskLevel: "low" },
        { name: "github.create_branch", description: "Create agent/* feature branches", riskLevel: "low" },
        { name: "github.open_pr", description: "Open pull requests with evidence", riskLevel: "medium" },
        { name: "github.merge_main", description: "Merge PR into protected main branch", riskLevel: "high" },
      ],
      lastSyncAt: now,
      createdAt: now,
    },
    {
      id: "conn-figma",
      workspaceId,
      slug: "figma",
      name: "Figma Design System",
      category: "core",
      authType: "api_token",
      status: "connected",
      encryptedConfig: null,
      maskedPreview: "figd_••••••92K",
      scopeMatrixJson: {
        "figma.get_file": "allow",
        "figma.get_tokens": "allow",
        "figma.post_comment": "hold",
      },
      discoveredToolsJson: [
        { name: "figma.get_file", description: "Inspect Figma frames, nodes, and layout specs", riskLevel: "low" },
        { name: "figma.get_tokens", description: "Extract design tokens and Tailwind variables", riskLevel: "low" },
        { name: "figma.post_comment", description: "Post review comment on Figma file", riskLevel: "medium" },
      ],
      lastSyncAt: now,
      createdAt: now,
    },
    {
      id: "conn-mysql-ro",
      workspaceId,
      slug: "mysql_readonly",
      name: "MySQL Production (Read-Only)",
      category: "database",
      authType: "connection_string",
      status: "connected",
      encryptedConfig: null,
      maskedPreview: "mysql://readonly@***:3306/novacraft_prod",
      scopeMatrixJson: {
        "mysql_readonly.show_tables": "allow",
        "mysql_readonly.describe": "allow",
        "mysql_readonly.query": "allow",
      },
      discoveredToolsJson: [
        { name: "mysql_readonly.show_tables", description: "List tables in read-only replica", riskLevel: "low" },
        { name: "mysql_readonly.describe", description: "Inspect table schemas and indexes", riskLevel: "low" },
        { name: "mysql_readonly.query", description: "Execute strictly read-only SELECT queries", riskLevel: "medium" },
      ],
      lastSyncAt: now,
      createdAt: now,
    },
  ];

  const agentConnectorPermissionRows: MemoryAgentConnectorPermissionRow[] = seed.agents.slice(0, 4).map((a) => ({
    id: `acp-${a.id}-gh`,
    workspaceId,
    agentId: a.id,
    connectorId: "conn-github",
    enabled: true,
    allowedScopesJson: ["github.read_repo", "github.create_branch", "github.open_pr"],
    updatedAt: now,
  }));

  const invoiceRows: MemoryWorkspaceInvoiceRow[] = seed.invoices.map((inv) => ({
    id: inv.id,
    workspaceId,
    periodLabel: inv.date,
    amountUsd: inv.amountUsd,
    storageGb: seed.company.storageUsedGb,
    apiTokensTotal: seed.company.todayTokens * 12,
    status: inv.status === "Paid" ? "paid" : "upcoming",
    createdAt: now,
  }));

  return {
    workspace,
    providers,
    departments: deptRows,
    agents: agentRows,
    agentVersions: agentVersionRows,
    firewallPolicies: firewallRows,
    approvals: approvalRows,
    usageLogs: usageRows,
    alerts: alertRows,
    auditLogs: auditRows,
    members,
    githubInstallations: githubInstallationsRows,
    projects: projectRows,
    projectTasks: projectTaskRows,
    sandboxRuns: sandboxRunRows,
    discordConnections: discordConnRows,
    humanQuestions: humanQuestionRows,
    hrEvaluations: hrEvalRows,
    goldenTasks: goldenTaskRows,
    goldenTaskRuns: [],
    trainingProposals: trainingProposalRows,
    knowledgeDocs: knowledgeDocRows,
    mcpConnectors: mcpConnectorRows,
    agentConnectorPermissions: agentConnectorPermissionRows,
    workspaceInvoices: invoiceRows,
    workspaceSkills: [],
    agentSkills: [],
  };
}

function getBucket(workspaceId: string): MemoryTenantBucket {
  const map = getFallbackMap();
  let bucket = map.get(workspaceId);
  if (!bucket) {
    bucket = seedMemoryTenant(workspaceId);
    map.set(workspaceId, bucket);
  }
  return bucket;
}

/**
 * STRICT APPLICATION-LEVEL TENANT ISOLATION LAYER FOR MYSQL 8+
 * Every query automatically filters by `workspace_id = workspaceId`.
 * `auditLogs` ONLY exposes `insert` and `list` (strictly append-only; no update/delete).
 */
export function withWorkspaceScope(workspaceId: string) {
  if (!workspaceId || workspaceId.trim().length < 4) {
    throw new Error("withWorkspaceScope requires a verified server-side workspaceId.");
  }

  const db = getMysqlDb();
  const strictRealtime =
    process.env.STRICT_REALTIME_MODE === "true" || Boolean(process.env.DATABASE_URL?.trim());
  if (!db && strictRealtime) {
    throw new Error(
      "STRICT_REALTIME_MODE: MySQL database connection is required. Demo in-memory fallback is disabled."
    );
  }

  return {
    workspaceId,
    driver: db ? ("mysql" as const) : ("memory_fallback" as const),

    workspace: {
      async get(): Promise<MemoryWorkspaceRow | null> {
        if (db) {
          const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).workspace;
      },
      async update(
        patch: Partial<
          Pick<
            MemoryWorkspaceRow,
            | "name"
            | "companyPaused"
            | "monthlyBudgetUsd"
            | "dailyTokenLimit"
            | "storageUsedGb"
            | "builtInVoiceCharsUsed"
            | "jarvisVoicePrefs"
            | "githubOrg"
            | "template"
          > & { onboardingCompleted?: boolean }
        >
      ): Promise<MemoryWorkspaceRow> {
        if (db) {
          await db.update(workspaces).set(patch).where(eq(workspaces.id, workspaceId));
          const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
          return rows[0]!;
        }
        const b = getBucket(workspaceId);
        b.workspace = { ...b.workspace, ...patch };
        return b.workspace;
      },
    },

    providers: {
      async list(): Promise<MemoryProviderRow[]> {
        if (db) {
          return db
            .select()
            .from(aiProviderConnections)
            .where(eq(aiProviderConnections.workspaceId, workspaceId));
        }
        return [...getBucket(workspaceId).providers];
      },
      async getByProvider(provider: AIProviderId): Promise<MemoryProviderRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(aiProviderConnections)
            .where(
              and(
                eq(aiProviderConnections.workspaceId, workspaceId),
                eq(aiProviderConnections.provider, provider)
              )
            )
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).providers.find((p) => p.provider === provider) ?? null;
      },
      async upsert(row: Omit<MemoryProviderRow, "id" | "workspaceId" | "updatedAt">): Promise<MemoryProviderRow> {
        const now = new Date();
        if (db) {
          const existing = await this.getByProvider(row.provider);
          if (existing) {
            await db
              .update(aiProviderConnections)
              .set({ ...row, updatedAt: now })
              .where(
                and(
                  eq(aiProviderConnections.id, existing.id),
                  eq(aiProviderConnections.workspaceId, workspaceId)
                )
              );
            return { ...existing, ...row, updatedAt: now };
          }
          const created: MemoryProviderRow = {
            id: crypto.randomUUID(),
            workspaceId,
            ...row,
            updatedAt: now,
          };
          await db.insert(aiProviderConnections).values(created);
          return created;
        }

        const b = getBucket(workspaceId);
        const idx = b.providers.findIndex((p) => p.provider === row.provider);
        if (idx >= 0) {
          b.providers[idx] = { ...b.providers[idx], ...row, updatedAt: now };
          return b.providers[idx];
        }
        const created: MemoryProviderRow = {
          id: crypto.randomUUID(),
          workspaceId,
          ...row,
          updatedAt: now,
        };
        b.providers.push(created);
        return created;
      },
    },

    departments: {
      async list(): Promise<MemoryDepartmentRow[]> {
        if (db) {
          return db.select().from(departments).where(eq(departments.workspaceId, workspaceId));
        }
        return [...getBucket(workspaceId).departments];
      },
      async getById(id: string): Promise<MemoryDepartmentRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(departments)
            .where(and(eq(departments.id, id), eq(departments.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).departments.find((d) => d.id === id) ?? null;
      },
      async create(input: Omit<MemoryDepartmentRow, "workspaceId" | "createdAt">): Promise<MemoryDepartmentRow> {
        const row: MemoryDepartmentRow = { ...input, workspaceId, createdAt: new Date() };
        if (db) {
          await db.insert(departments).values(row);
          return row;
        }
        getBucket(workspaceId).departments.push(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<Pick<MemoryDepartmentRow, "paused" | "dailyTokenLimit" | "monthlyBudgetUsd">>
      ): Promise<MemoryDepartmentRow | null> {
        if (db) {
          await db
            .update(departments)
            .set(patch)
            .where(and(eq(departments.id, id), eq(departments.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const b = getBucket(workspaceId);
        const d = b.departments.find((x) => x.id === id);
        if (!d) return null;
        Object.assign(d, patch);
        return d;
      },
      async setAllPaused(paused: boolean): Promise<void> {
        if (db) {
          await db.update(departments).set({ paused }).where(eq(departments.workspaceId, workspaceId));
          return;
        }
        getBucket(workspaceId).departments.forEach((d) => {
          d.paused = paused;
        });
      },
    },

    agents: {
      async list(): Promise<MemoryAgentRow[]> {
        if (db) {
          return db.select().from(agents).where(eq(agents.workspaceId, workspaceId));
        }
        return [...getBucket(workspaceId).agents];
      },
      async getById(id: string): Promise<MemoryAgentRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(agents)
            .where(and(eq(agents.id, id), eq(agents.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).agents.find((a) => a.id === id) ?? null;
      },
      async create(input: Omit<MemoryAgentRow, "workspaceId" | "createdAt">): Promise<MemoryAgentRow> {
        const row: MemoryAgentRow = { ...input, workspaceId, createdAt: new Date() };
        if (db) {
          await db.insert(agents).values(row);
          return row;
        }
        getBucket(workspaceId).agents.unshift(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<
          Pick<
            MemoryAgentRow,
            "status" | "model" | "credentialSource" | "dailyTokenLimit" | "score" | "level" | "memory" | "promptConfig5Layer"
          >
        >
      ): Promise<MemoryAgentRow | null> {
        if (db) {
          await db
            .update(agents)
            .set(patch)
            .where(and(eq(agents.id, id), eq(agents.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const b = getBucket(workspaceId);
        const a = b.agents.find((x) => x.id === id);
        if (!a) return null;
        Object.assign(a, patch);
        return a;
      },
      async setStatusByDepartment(departmentId: string, status: AgentStatus): Promise<void> {
        if (db) {
          await db
            .update(agents)
            .set({ status })
            .where(and(eq(agents.departmentId, departmentId), eq(agents.workspaceId, workspaceId)));
          return;
        }
        getBucket(workspaceId).agents.forEach((a) => {
          if (a.departmentId === departmentId) a.status = status;
        });
      },
      async setAllStatus(status: AgentStatus): Promise<void> {
        if (db) {
          await db.update(agents).set({ status }).where(eq(agents.workspaceId, workspaceId));
          return;
        }
        getBucket(workspaceId).agents.forEach((a) => {
          a.status = status;
        });
      },
    },

    agentVersions: {
      async listByAgent(agentId: string): Promise<MemoryAgentVersionRow[]> {
        if (db) {
          return db
            .select()
            .from(agentVersions)
            .where(and(eq(agentVersions.agentId, agentId), eq(agentVersions.workspaceId, workspaceId)))
            .orderBy(desc(agentVersions.createdAt));
        }
        return getBucket(workspaceId).agentVersions.filter((v) => v.agentId === agentId);
      },
      async create(input: Omit<MemoryAgentVersionRow, "workspaceId" | "createdAt">): Promise<MemoryAgentVersionRow> {
        const row: MemoryAgentVersionRow = { ...input, workspaceId, createdAt: new Date() };
        if (db) {
          if (row.active) {
            await db
              .update(agentVersions)
              .set({ active: false })
              .where(and(eq(agentVersions.agentId, row.agentId), eq(agentVersions.workspaceId, workspaceId)));
          }
          await db.insert(agentVersions).values(row);
          return row;
        }
        if (row.active) {
          getBucket(workspaceId).agentVersions.forEach((v) => {
            if (v.agentId === row.agentId) v.active = false;
          });
        }
        getBucket(workspaceId).agentVersions.unshift(row);
        return row;
      },
      async activateVersion(agentId: string, version: string): Promise<MemoryAgentVersionRow | null> {
        const list = await this.listByAgent(agentId);
        const target = list.find((v) => v.version === version);
        if (!target) return null;
        if (db) {
          await db
            .update(agentVersions)
            .set({ active: false })
            .where(and(eq(agentVersions.agentId, agentId), eq(agentVersions.workspaceId, workspaceId)));
          await db
            .update(agentVersions)
            .set({ active: true })
            .where(and(eq(agentVersions.id, target.id), eq(agentVersions.workspaceId, workspaceId)));
          return { ...target, active: true };
        }
        getBucket(workspaceId).agentVersions.forEach((v) => {
          if (v.agentId === agentId) v.active = v.version === version;
        });
        return { ...target, active: true };
      },
    },

    firewallPolicies: {
      async getByAgent(agentId: string): Promise<MemoryFirewallRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(firewallPolicies)
            .where(and(eq(firewallPolicies.agentId, agentId), eq(firewallPolicies.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).firewallPolicies.find((f) => f.agentId === agentId) ?? null;
      },
      async upsert(row: Omit<MemoryFirewallRow, "id" | "workspaceId">): Promise<MemoryFirewallRow> {
        if (db) {
          const existing = await this.getByAgent(row.agentId);
          if (existing) {
            await db
              .update(firewallPolicies)
              .set(row)
              .where(
                and(eq(firewallPolicies.id, existing.id), eq(firewallPolicies.workspaceId, workspaceId))
              );
            return { ...existing, ...row };
          }
          const created: MemoryFirewallRow = { id: crypto.randomUUID(), workspaceId, ...row };
          await db.insert(firewallPolicies).values(created);
          return created;
        }
        const b = getBucket(workspaceId);
        const idx = b.firewallPolicies.findIndex((f) => f.agentId === row.agentId);
        if (idx >= 0) {
          b.firewallPolicies[idx] = { ...b.firewallPolicies[idx], ...row };
          return b.firewallPolicies[idx];
        }
        const created: MemoryFirewallRow = { id: crypto.randomUUID(), workspaceId, ...row };
        b.firewallPolicies.push(created);
        return created;
      },
    },

    approvals: {
      async list(): Promise<MemoryApprovalRow[]> {
        if (db) {
          return db
            .select()
            .from(approvalRequests)
            .where(eq(approvalRequests.workspaceId, workspaceId))
            .orderBy(desc(approvalRequests.createdAt));
        }
        return [...getBucket(workspaceId).approvals];
      },
      async getById(id: string): Promise<MemoryApprovalRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(approvalRequests)
            .where(and(eq(approvalRequests.id, id), eq(approvalRequests.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).approvals.find((a) => a.id === id) ?? null;
      },
      async create(
        input: Omit<MemoryApprovalRow, "workspaceId" | "createdAt">
      ): Promise<MemoryApprovalRow> {
        const row: MemoryApprovalRow = {
          ...input,
          workspaceId,
          createdAt: new Date(),
        };
        if (db) {
          await db.insert(approvalRequests).values(row);
          return row;
        }
        getBucket(workspaceId).approvals.unshift(row);
        return row;
      },
      async updateStatus(
        id: string,
        status: ApprovalStatus,
        opts?: { twoFactorVerified?: boolean; payloadPatch?: Partial<ApprovalPayloadJson> }
      ): Promise<MemoryApprovalRow | null> {
        const existing = await this.getById(id);
        if (!existing) return null;
        const nextPayload = opts?.payloadPatch ? { ...existing.payload, ...opts.payloadPatch } : existing.payload;
        if (db) {
          await db
            .update(approvalRequests)
            .set({
              status,
              payload: nextPayload,
              twoFactorVerified: opts?.twoFactorVerified ?? existing.twoFactorVerified,
            })
            .where(and(eq(approvalRequests.id, id), eq(approvalRequests.workspaceId, workspaceId)));
          return this.getById(id);
        }
        existing.status = status;
        existing.payload = nextPayload;
        if (typeof opts?.twoFactorVerified === "boolean") {
          existing.twoFactorVerified = opts.twoFactorVerified;
        }
        return existing;
      },
    },

    usageLogs: {
      async insert(input: Omit<MemoryUsageLogRow, "id" | "workspaceId" | "createdAt">): Promise<MemoryUsageLogRow> {
        const row: MemoryUsageLogRow = {
          id: crypto.randomUUID(),
          workspaceId,
          ...input,
          createdAt: new Date(),
        };
        if (db) {
          await db.insert(usageLogs).values(row);
          return row;
        }
        getBucket(workspaceId).usageLogs.unshift(row);
        return row;
      },
      async list(opts?: { since?: Date; authMethod?: AIAuthMethod }): Promise<MemoryUsageLogRow[]> {
        if (db) {
          const conditions = [eq(usageLogs.workspaceId, workspaceId)];
          if (opts?.since) conditions.push(gte(usageLogs.createdAt, opts.since));
          if (opts?.authMethod) conditions.push(eq(usageLogs.authMethod, opts.authMethod));
          return db
            .select()
            .from(usageLogs)
            .where(and(...conditions))
            .orderBy(desc(usageLogs.createdAt));
        }
        return getBucket(workspaceId).usageLogs.filter((u) => {
          if (opts?.since && u.createdAt < opts.since) return false;
          if (opts?.authMethod && u.authMethod !== opts.authMethod) return false;
          return true;
        });
      },
    },

    alerts: {
      async list(): Promise<MemoryAlertRow[]> {
        if (db) {
          return db
            .select()
            .from(alerts)
            .where(eq(alerts.workspaceId, workspaceId))
            .orderBy(desc(alerts.createdAt));
        }
        return [...getBucket(workspaceId).alerts];
      },
      async insert(input: Omit<MemoryAlertRow, "id" | "workspaceId" | "createdAt">): Promise<MemoryAlertRow> {
        const row: MemoryAlertRow = {
          id: `alt-${crypto.randomBytes(4).toString("hex")}`,
          workspaceId,
          ...input,
          createdAt: new Date(),
        };
        if (db) {
          await db.insert(alerts).values(row);
          return row;
        }
        getBucket(workspaceId).alerts.unshift(row);
        return row;
      },
      async resolve(id: string): Promise<boolean> {
        if (db) {
          await db
            .update(alerts)
            .set({ resolved: true })
            .where(and(eq(alerts.id, id), eq(alerts.workspaceId, workspaceId)));
          return true;
        }
        const a = getBucket(workspaceId).alerts.find((x) => x.id === id);
        if (!a) return false;
        a.resolved = true;
        return true;
      },
    },

    members: {
      async list() {
        if (db) {
          return db.select().from(workspaceMembers).where(eq(workspaceMembers.workspaceId, workspaceId));
        }
        return [...getBucket(workspaceId).members];
      },
    },

    /**
     * APPEND-ONLY IMMUTABLE AUDIT LOGS
     * Only `insert` and `list` exist on this scope — NO update or delete methods are exposed.
     */
    auditLogs: {
      async insert(input: {
        actor: string;
        action: string;
        target: string;
        metadata?: Record<string, unknown>;
      }): Promise<MemoryAuditLogRow> {
        const row: MemoryAuditLogRow = {
          id: `aud-${crypto.randomBytes(5).toString("hex")}`,
          workspaceId,
          actor: input.actor,
          action: input.action,
          target: input.target,
          metadata: input.metadata ?? null,
          createdAt: new Date(),
        };
        if (db) {
          await db.insert(auditLogs).values(row);
          return row;
        }
        getBucket(workspaceId).auditLogs.unshift(row);
        return row;
      },
      async list(opts?: { since?: Date; actionPrefix?: string; limit?: number }): Promise<MemoryAuditLogRow[]> {
        let rows: MemoryAuditLogRow[];
        if (db) {
          const conditions = [eq(auditLogs.workspaceId, workspaceId)];
          if (opts?.since) conditions.push(gte(auditLogs.createdAt, opts.since));
          rows = await db
            .select()
            .from(auditLogs)
            .where(and(...conditions))
            .orderBy(desc(auditLogs.createdAt))
            .limit(opts?.limit ?? 200);
        } else {
          rows = getBucket(workspaceId).auditLogs.filter((r) => {
            if (opts?.since && r.createdAt < opts.since) return false;
            return true;
          });
        }
        if (opts?.actionPrefix) {
          rows = rows.filter((r) => r.action.startsWith(opts.actionPrefix!));
        }
        return rows.slice(0, opts?.limit ?? 200);
      },
    },

    githubInstallations: {
      async list(): Promise<MemoryGitHubInstallationRow[]> {
        if (db) {
          return db
            .select()
            .from(githubInstallations)
            .where(eq(githubInstallations.workspaceId, workspaceId))
            .orderBy(desc(githubInstallations.updatedAt));
        }
        return [...getBucket(workspaceId).githubInstallations];
      },
      async getActive(): Promise<MemoryGitHubInstallationRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(githubInstallations)
            .where(
              and(
                eq(githubInstallations.workspaceId, workspaceId),
                eq(githubInstallations.status, "active")
              )
            )
            .orderBy(desc(githubInstallations.updatedAt))
            .limit(1);
          return rows[0] ?? null;
        }
        return (
          getBucket(workspaceId).githubInstallations.find((g) => g.status === "active") ?? null
        );
      },
      async upsert(
        input: Omit<MemoryGitHubInstallationRow, "id" | "workspaceId" | "createdAt" | "updatedAt">
      ): Promise<MemoryGitHubInstallationRow> {
        const now = new Date();
        if (db) {
          const existing = await db
            .select()
            .from(githubInstallations)
            .where(
              and(
                eq(githubInstallations.workspaceId, workspaceId),
                eq(githubInstallations.org, input.org)
              )
            )
            .limit(1);
          if (existing[0]) {
            await db
              .update(githubInstallations)
              .set({ ...input, updatedAt: now })
              .where(
                and(
                  eq(githubInstallations.id, existing[0].id),
                  eq(githubInstallations.workspaceId, workspaceId)
                )
              );
            return { ...existing[0], ...input, updatedAt: now };
          }
          const created: MemoryGitHubInstallationRow = {
            id: crypto.randomUUID(),
            workspaceId,
            ...input,
            createdAt: now,
            updatedAt: now,
          };
          await db.insert(githubInstallations).values(created);
          return created;
        }
        const b = getBucket(workspaceId);
        const idx = b.githubInstallations.findIndex((g) => g.org === input.org);
        if (idx >= 0) {
          b.githubInstallations[idx] = { ...b.githubInstallations[idx], ...input, updatedAt: now };
          return b.githubInstallations[idx];
        }
        const created: MemoryGitHubInstallationRow = {
          id: crypto.randomUUID(),
          workspaceId,
          ...input,
          createdAt: now,
          updatedAt: now,
        };
        b.githubInstallations.unshift(created);
        return created;
      },
      async disconnectAll(): Promise<void> {
        const now = new Date();
        if (db) {
          await db
            .update(githubInstallations)
            .set({ status: "disconnected", updatedAt: now })
            .where(eq(githubInstallations.workspaceId, workspaceId));
          return;
        }
        getBucket(workspaceId).githubInstallations.forEach((g) => {
          g.status = "disconnected";
          g.updatedAt = now;
        });
      },
    },

    projects: {
      async list(): Promise<MemoryProjectRow[]> {
        if (db) {
          return db
            .select()
            .from(projects)
            .where(eq(projects.workspaceId, workspaceId))
            .orderBy(desc(projects.updatedAt));
        }
        return [...getBucket(workspaceId).projects];
      },
      async getById(id: string): Promise<MemoryProjectRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(projects)
            .where(and(eq(projects.id, id), eq(projects.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).projects.find((p) => p.id === id) ?? null;
      },
      async create(
        input: Omit<MemoryProjectRow, "workspaceId" | "createdAt" | "updatedAt">
      ): Promise<MemoryProjectRow> {
        const now = new Date();
        const row: MemoryProjectRow = { ...input, workspaceId, createdAt: now, updatedAt: now };
        if (db) {
          await db.insert(projects).values(row);
          return row;
        }
        getBucket(workspaceId).projects.unshift(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<Pick<MemoryProjectRow, "status" | "storageMb" | "qualityGates" | "defaultBranch">>
      ): Promise<MemoryProjectRow | null> {
        const now = new Date();
        if (db) {
          await db
            .update(projects)
            .set({ ...patch, updatedAt: now })
            .where(and(eq(projects.id, id), eq(projects.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const p = getBucket(workspaceId).projects.find((x) => x.id === id);
        if (!p) return null;
        Object.assign(p, patch, { updatedAt: now });
        return p;
      },
    },

    projectTasks: {
      async list(projectId?: string): Promise<MemoryProjectTaskRow[]> {
        if (db) {
          const conds = [eq(projectTasks.workspaceId, workspaceId)];
          if (projectId) conds.push(eq(projectTasks.projectId, projectId));
          return db
            .select()
            .from(projectTasks)
            .where(and(...conds))
            .orderBy(desc(projectTasks.updatedAt));
        }
        return getBucket(workspaceId).projectTasks.filter((t) =>
          projectId ? t.projectId === projectId : true
        );
      },
      async getById(id: string): Promise<MemoryProjectTaskRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(projectTasks)
            .where(and(eq(projectTasks.id, id), eq(projectTasks.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).projectTasks.find((t) => t.id === id) ?? null;
      },
      async create(
        input: Omit<MemoryProjectTaskRow, "workspaceId" | "createdAt" | "updatedAt">
      ): Promise<MemoryProjectTaskRow> {
        const now = new Date();
        const row: MemoryProjectTaskRow = { ...input, workspaceId, createdAt: now, updatedAt: now };
        if (db) {
          await db.insert(projectTasks).values(row);
          return row;
        }
        getBucket(workspaceId).projectTasks.unshift(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<
          Pick<
            MemoryProjectTaskRow,
            | "kanbanStage"
            | "assignedAgentId"
            | "branchName"
            | "prNumber"
            | "prUrl"
            | "qualityGateStatus"
            | "evidenceIds"
            | "reworkCount"
          >
        >
      ): Promise<MemoryProjectTaskRow | null> {
        const now = new Date();
        if (db) {
          await db
            .update(projectTasks)
            .set({ ...patch, updatedAt: now })
            .where(and(eq(projectTasks.id, id), eq(projectTasks.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const t = getBucket(workspaceId).projectTasks.find((x) => x.id === id);
        if (!t) return null;
        Object.assign(t, patch, { updatedAt: now });
        return t;
      },
    },

    sandboxRuns: {
      async list(limit = 30): Promise<MemorySandboxRunRow[]> {
        if (db) {
          return db
            .select()
            .from(sandboxRuns)
            .where(eq(sandboxRuns.workspaceId, workspaceId))
            .orderBy(desc(sandboxRuns.startedAt))
            .limit(limit);
        }
        return getBucket(workspaceId).sandboxRuns.slice(0, limit);
      },
      async getById(id: string): Promise<MemorySandboxRunRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(sandboxRuns)
            .where(and(eq(sandboxRuns.id, id), eq(sandboxRuns.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).sandboxRuns.find((r) => r.id === id) ?? null;
      },
      async create(
        input: Omit<MemorySandboxRunRow, "workspaceId" | "startedAt">
      ): Promise<MemorySandboxRunRow> {
        const row: MemorySandboxRunRow = { ...input, workspaceId, startedAt: new Date() };
        if (db) {
          await db.insert(sandboxRuns).values(row);
          return row;
        }
        getBucket(workspaceId).sandboxRuns.unshift(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<
          Pick<
            MemorySandboxRunRow,
            "containerId" | "mode" | "status" | "branchName" | "diskUsedMb" | "exitSummary" | "destroyedAt"
          >
        >
      ): Promise<MemorySandboxRunRow | null> {
        if (db) {
          await db
            .update(sandboxRuns)
            .set(patch)
            .where(and(eq(sandboxRuns.id, id), eq(sandboxRuns.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const r = getBucket(workspaceId).sandboxRuns.find((x) => x.id === id);
        if (!r) return null;
        Object.assign(r, patch);
        return r;
      },
      async countActive(): Promise<number> {
        const activeStatuses: SandboxRunStatus[] = [
          "provisioning",
          "cloning",
          "running",
          "verifying",
          "cleaning_up",
        ];
        const rows = await this.list(100);
        return rows.filter((r) => activeStatuses.includes(r.status)).length;
      },
    },

    discordConnections: {
      async get(): Promise<MemoryDiscordConnectionRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(discordConnections)
            .where(eq(discordConnections.workspaceId, workspaceId))
            .orderBy(desc(discordConnections.updatedAt))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).discordConnections[0] ?? null;
      },
      async upsert(
        input: Omit<MemoryDiscordConnectionRow, "id" | "workspaceId" | "createdAt" | "updatedAt">
      ): Promise<MemoryDiscordConnectionRow> {
        const now = new Date();
        if (db) {
          const existing = await this.get();
          if (existing) {
            await db
              .update(discordConnections)
              .set({ ...input, updatedAt: now })
              .where(
                and(
                  eq(discordConnections.id, existing.id),
                  eq(discordConnections.workspaceId, workspaceId)
                )
              );
            return { ...existing, ...input, updatedAt: now };
          }
          const created: MemoryDiscordConnectionRow = {
            id: crypto.randomUUID(),
            workspaceId,
            ...input,
            createdAt: now,
            updatedAt: now,
          };
          await db.insert(discordConnections).values(created);
          return created;
        }
        const b = getBucket(workspaceId);
        if (b.discordConnections[0]) {
          b.discordConnections[0] = { ...b.discordConnections[0], ...input, updatedAt: now };
          return b.discordConnections[0];
        }
        const created: MemoryDiscordConnectionRow = {
          id: crypto.randomUUID(),
          workspaceId,
          ...input,
          createdAt: now,
          updatedAt: now,
        };
        b.discordConnections.unshift(created);
        return created;
      },
      async updateHeartbeat(): Promise<void> {
        const now = new Date();
        if (db) {
          await db
            .update(discordConnections)
            .set({ lastHeartbeatAt: now, connected: true, updatedAt: now })
            .where(eq(discordConnections.workspaceId, workspaceId));
          return;
        }
        if (getBucket(workspaceId).discordConnections[0]) {
          getBucket(workspaceId).discordConnections[0].lastHeartbeatAt = now;
          getBucket(workspaceId).discordConnections[0].connected = true;
        }
      },
      async disconnect(): Promise<void> {
        const now = new Date();
        if (db) {
          await db
            .update(discordConnections)
            .set({ connected: false, updatedAt: now })
            .where(eq(discordConnections.workspaceId, workspaceId));
          return;
        }
        getBucket(workspaceId).discordConnections.forEach((d) => {
          d.connected = false;
          d.updatedAt = now;
        });
      },
    },

    humanQuestions: {
      async list(): Promise<MemoryHumanQuestionRow[]> {
        if (db) {
          return db
            .select()
            .from(humanQuestions)
            .where(eq(humanQuestions.workspaceId, workspaceId))
            .orderBy(desc(humanQuestions.createdAt));
        }
        return [...getBucket(workspaceId).humanQuestions];
      },
      async getById(id: string): Promise<MemoryHumanQuestionRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(humanQuestions)
            .where(and(eq(humanQuestions.id, id), eq(humanQuestions.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).humanQuestions.find((q) => q.id === id) ?? null;
      },
      async create(
        input: Omit<MemoryHumanQuestionRow, "workspaceId" | "createdAt" | "answeredAt">
      ): Promise<MemoryHumanQuestionRow> {
        const row: MemoryHumanQuestionRow = {
          ...input,
          workspaceId,
          createdAt: new Date(),
          answeredAt: null,
        };
        if (db) {
          await db.insert(humanQuestions).values(row);
          return row;
        }
        getBucket(workspaceId).humanQuestions.unshift(row);
        return row;
      },
      async answer(id: string, answer: string, answeredBy: string): Promise<MemoryHumanQuestionRow | null> {
        const now = new Date();
        if (db) {
          await db
            .update(humanQuestions)
            .set({ answer, status: "answered", answeredBy, answeredAt: now })
            .where(and(eq(humanQuestions.id, id), eq(humanQuestions.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const q = getBucket(workspaceId).humanQuestions.find((x) => x.id === id);
        if (!q) return null;
        q.answer = answer;
        q.status = "answered";
        q.answeredBy = answeredBy;
        q.answeredAt = now;
        return q;
      },
    },

    hrEvaluations: {
      async list(): Promise<MemoryHrEvaluationRow[]> {
        if (db) {
          return db
            .select()
            .from(hrEvaluations)
            .where(eq(hrEvaluations.workspaceId, workspaceId))
            .orderBy(desc(hrEvaluations.evaluatedAt));
        }
        return [...getBucket(workspaceId).hrEvaluations];
      },
      async insert(
        input: Omit<MemoryHrEvaluationRow, "id" | "workspaceId" | "evaluatedAt">
      ): Promise<MemoryHrEvaluationRow> {
        const row: MemoryHrEvaluationRow = {
          id: `hre-${crypto.randomBytes(4).toString("hex")}`,
          workspaceId,
          ...input,
          evaluatedAt: new Date(),
        };
        if (db) {
          await db.insert(hrEvaluations).values(row);
          return row;
        }
        getBucket(workspaceId).hrEvaluations.unshift(row);
        return row;
      },
    },

    goldenTasks: {
      async list(role?: string): Promise<MemoryGoldenTaskRow[]> {
        let rows: MemoryGoldenTaskRow[];
        if (db) {
          rows = await db
            .select()
            .from(goldenTasks)
            .where(eq(goldenTasks.workspaceId, workspaceId));
        } else {
          rows = [...getBucket(workspaceId).goldenTasks];
        }
        if (role) {
          const matched = rows.filter((t) =>
            role.toLowerCase().includes(t.role.toLowerCase()) ||
            t.role.toLowerCase().includes(role.toLowerCase())
          );
          if (matched.length > 0) return matched;
        }
        return rows;
      },
      async create(input: Omit<MemoryGoldenTaskRow, "workspaceId" | "createdAt">): Promise<MemoryGoldenTaskRow> {
        const row: MemoryGoldenTaskRow = { ...input, workspaceId, createdAt: new Date() };
        if (db) {
          await db.insert(goldenTasks).values(row);
          return row;
        }
        getBucket(workspaceId).goldenTasks.push(row);
        return row;
      },
    },

    goldenTaskRuns: {
      async list(agentId?: string): Promise<MemoryGoldenTaskRunRow[]> {
        if (db) {
          const conds = [eq(goldenTaskRuns.workspaceId, workspaceId)];
          if (agentId) conds.push(eq(goldenTaskRuns.agentId, agentId));
          return db
            .select()
            .from(goldenTaskRuns)
            .where(and(...conds))
            .orderBy(desc(goldenTaskRuns.createdAt));
        }
        return getBucket(workspaceId).goldenTaskRuns.filter((r) =>
          agentId ? r.agentId === agentId : true
        );
      },
      async insert(
        input: Omit<MemoryGoldenTaskRunRow, "id" | "workspaceId" | "createdAt">
      ): Promise<MemoryGoldenTaskRunRow> {
        const row: MemoryGoldenTaskRunRow = {
          id: `gtr-${crypto.randomBytes(4).toString("hex")}`,
          workspaceId,
          ...input,
          createdAt: new Date(),
        };
        if (db) {
          await db.insert(goldenTaskRuns).values(row);
          return row;
        }
        getBucket(workspaceId).goldenTaskRuns.unshift(row);
        return row;
      },
    },

    trainingProposals: {
      async list(): Promise<MemoryTrainingProposalRow[]> {
        if (db) {
          return db
            .select()
            .from(trainingProposals)
            .where(eq(trainingProposals.workspaceId, workspaceId))
            .orderBy(desc(trainingProposals.createdAt));
        }
        return [...getBucket(workspaceId).trainingProposals];
      },
      async getById(id: string): Promise<MemoryTrainingProposalRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(trainingProposals)
            .where(and(eq(trainingProposals.id, id), eq(trainingProposals.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).trainingProposals.find((t) => t.id === id) ?? null;
      },
      async create(
        input: Omit<MemoryTrainingProposalRow, "workspaceId" | "createdAt">
      ): Promise<MemoryTrainingProposalRow> {
        const row: MemoryTrainingProposalRow = { ...input, workspaceId, createdAt: new Date() };
        if (db) {
          await db.insert(trainingProposals).values(row);
          return row;
        }
        getBucket(workspaceId).trainingProposals.unshift(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<
          Pick<
            MemoryTrainingProposalRow,
            "status" | "beforeScore" | "afterScore" | "proposedPromptPatchJson" | "approvalId"
          >
        >
      ): Promise<MemoryTrainingProposalRow | null> {
        if (db) {
          await db
            .update(trainingProposals)
            .set(patch)
            .where(and(eq(trainingProposals.id, id), eq(trainingProposals.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const t = getBucket(workspaceId).trainingProposals.find((x) => x.id === id);
        if (!t) return null;
        Object.assign(t, patch);
        return t;
      },
    },

    knowledgeDocs: {
      async list(): Promise<MemoryKnowledgeDocRow[]> {
        if (db) {
          return db
            .select()
            .from(knowledgeDocs)
            .where(eq(knowledgeDocs.workspaceId, workspaceId))
            .orderBy(desc(knowledgeDocs.updatedAt));
        }
        return [...getBucket(workspaceId).knowledgeDocs];
      },
      async getById(id: string): Promise<MemoryKnowledgeDocRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(knowledgeDocs)
            .where(and(eq(knowledgeDocs.id, id), eq(knowledgeDocs.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).knowledgeDocs.find((d) => d.id === id) ?? null;
      },
      async create(
        input: Omit<MemoryKnowledgeDocRow, "workspaceId" | "updatedAt">
      ): Promise<MemoryKnowledgeDocRow> {
        const row: MemoryKnowledgeDocRow = { ...input, workspaceId, updatedAt: new Date() };
        if (db) {
          await db.insert(knowledgeDocs).values(row);
          return row;
        }
        getBucket(workspaceId).knowledgeDocs.unshift(row);
        return row;
      },
      async update(
        id: string,
        patch: Partial<Pick<MemoryKnowledgeDocRow, "title" | "category" | "content" | "embeddingJson" | "tagsJson">>
      ): Promise<MemoryKnowledgeDocRow | null> {
        const now = new Date();
        if (db) {
          await db
            .update(knowledgeDocs)
            .set({ ...patch, updatedAt: now })
            .where(and(eq(knowledgeDocs.id, id), eq(knowledgeDocs.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const d = getBucket(workspaceId).knowledgeDocs.find((x) => x.id === id);
        if (!d) return null;
        Object.assign(d, patch, { updatedAt: now });
        return d;
      },
      async remove(id: string): Promise<boolean> {
        if (db) {
          await db
            .delete(knowledgeDocs)
            .where(and(eq(knowledgeDocs.id, id), eq(knowledgeDocs.workspaceId, workspaceId)));
          return true;
        }
        const b = getBucket(workspaceId);
        const before = b.knowledgeDocs.length;
        b.knowledgeDocs = b.knowledgeDocs.filter((d) => d.id !== id);
        return b.knowledgeDocs.length < before;
      },
    },

    mcpConnectors: {
      async list(): Promise<MemoryMcpConnectorRow[]> {
        if (db) {
          return db
            .select()
            .from(mcpConnectors)
            .where(eq(mcpConnectors.workspaceId, workspaceId))
            .orderBy(desc(mcpConnectors.createdAt));
        }
        return [...getBucket(workspaceId).mcpConnectors];
      },
      async getById(id: string): Promise<MemoryMcpConnectorRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(mcpConnectors)
            .where(and(eq(mcpConnectors.id, id), eq(mcpConnectors.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).mcpConnectors.find((c) => c.id === id) ?? null;
      },
      async getBySlug(slug: ConnectorSlug): Promise<MemoryMcpConnectorRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(mcpConnectors)
            .where(and(eq(mcpConnectors.slug, slug), eq(mcpConnectors.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).mcpConnectors.find((c) => c.slug === slug) ?? null;
      },
      async upsert(
        input: Omit<MemoryMcpConnectorRow, "workspaceId" | "createdAt">
      ): Promise<MemoryMcpConnectorRow> {
        if (db) {
          const existing = await this.getById(input.id);
          if (existing) {
            await db
              .update(mcpConnectors)
              .set({
                slug: input.slug,
                name: input.name,
                category: input.category,
                authType: input.authType,
                status: input.status,
                encryptedConfig: input.encryptedConfig,
                maskedPreview: input.maskedPreview,
                scopeMatrixJson: input.scopeMatrixJson,
                discoveredToolsJson: input.discoveredToolsJson,
                lastSyncAt: input.lastSyncAt,
              })
              .where(and(eq(mcpConnectors.id, input.id), eq(mcpConnectors.workspaceId, workspaceId)));
            return { ...existing, ...input };
          }
          const created: MemoryMcpConnectorRow = { ...input, workspaceId, createdAt: new Date() };
          await db.insert(mcpConnectors).values(created);
          return created;
        }
        const b = getBucket(workspaceId);
        const idx = b.mcpConnectors.findIndex((c) => c.id === input.id);
        if (idx >= 0) {
          b.mcpConnectors[idx] = { ...b.mcpConnectors[idx], ...input };
          return b.mcpConnectors[idx];
        }
        const created: MemoryMcpConnectorRow = { ...input, workspaceId, createdAt: new Date() };
        b.mcpConnectors.unshift(created);
        return created;
      },
      async delete(id: string): Promise<boolean> {
        if (db) {
          await db
            .delete(mcpConnectors)
            .where(and(eq(mcpConnectors.id, id), eq(mcpConnectors.workspaceId, workspaceId)));
          return true;
        }
        const b = getBucket(workspaceId);
        const before = b.mcpConnectors.length;
        b.mcpConnectors = b.mcpConnectors.filter((c) => c.id !== id);
        b.agentConnectorPermissions = b.agentConnectorPermissions.filter((p) => p.connectorId !== id);
        return b.mcpConnectors.length < before;
      },
    },

    agentConnectorPermissions: {
      async list(opts?: { agentId?: string; connectorId?: string }): Promise<MemoryAgentConnectorPermissionRow[]> {
        if (db) {
          const conds = [eq(agentConnectorPermissions.workspaceId, workspaceId)];
          if (opts?.agentId) conds.push(eq(agentConnectorPermissions.agentId, opts.agentId));
          if (opts?.connectorId) conds.push(eq(agentConnectorPermissions.connectorId, opts.connectorId));
          return db.select().from(agentConnectorPermissions).where(and(...conds));
        }
        return getBucket(workspaceId).agentConnectorPermissions.filter((p) => {
          if (opts?.agentId && p.agentId !== opts.agentId) return false;
          if (opts?.connectorId && p.connectorId !== opts.connectorId) return false;
          return true;
        });
      },
      async getForAgentConnector(
        agentId: string,
        connectorId: string
      ): Promise<MemoryAgentConnectorPermissionRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(agentConnectorPermissions)
            .where(
              and(
                eq(agentConnectorPermissions.workspaceId, workspaceId),
                eq(agentConnectorPermissions.agentId, agentId),
                eq(agentConnectorPermissions.connectorId, connectorId)
              )
            )
            .limit(1);
          return rows[0] ?? null;
        }
        return (
          getBucket(workspaceId).agentConnectorPermissions.find(
            (p) => p.agentId === agentId && p.connectorId === connectorId
          ) ?? null
        );
      },
      async upsert(input: {
        agentId: string;
        connectorId: string;
        enabled: boolean;
        allowedScopesJson: string[];
      }): Promise<MemoryAgentConnectorPermissionRow> {
        const now = new Date();
        const existing = await this.getForAgentConnector(input.agentId, input.connectorId);
        if (existing) {
          if (db) {
            await db
              .update(agentConnectorPermissions)
              .set({
                enabled: input.enabled,
                allowedScopesJson: input.allowedScopesJson,
                updatedAt: now,
              })
              .where(
                and(
                  eq(agentConnectorPermissions.id, existing.id),
                  eq(agentConnectorPermissions.workspaceId, workspaceId)
                )
              );
            return { ...existing, ...input, updatedAt: now };
          }
          Object.assign(existing, input, { updatedAt: now });
          return existing;
        }
        const created: MemoryAgentConnectorPermissionRow = {
          id: `acp-${crypto.randomBytes(6).toString("hex")}`,
          workspaceId,
          agentId: input.agentId,
          connectorId: input.connectorId,
          enabled: input.enabled,
          allowedScopesJson: input.allowedScopesJson,
          updatedAt: now,
        };
        if (db) {
          await db.insert(agentConnectorPermissions).values(created);
          return created;
        }
        getBucket(workspaceId).agentConnectorPermissions.push(created);
        return created;
      },
    },

    workspaceInvoices: {
      async list(): Promise<MemoryWorkspaceInvoiceRow[]> {
        if (db) {
          return db
            .select()
            .from(workspaceInvoices)
            .where(eq(workspaceInvoices.workspaceId, workspaceId))
            .orderBy(desc(workspaceInvoices.createdAt));
        }
        return [...getBucket(workspaceId).workspaceInvoices];
      },
    },

    workspaceSkills: {
      async list(): Promise<MemoryWorkspaceSkillRow[]> {
        if (db) {
          return db
            .select()
            .from(workspaceSkills)
            .where(eq(workspaceSkills.workspaceId, workspaceId))
            .orderBy(desc(workspaceSkills.createdAt));
        }
        return [...getBucket(workspaceId).workspaceSkills];
      },
      async getById(id: string): Promise<MemoryWorkspaceSkillRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(workspaceSkills)
            .where(and(eq(workspaceSkills.id, id), eq(workspaceSkills.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).workspaceSkills.find((s) => s.id === id) ?? null;
      },
      async getBySlug(slug: string): Promise<MemoryWorkspaceSkillRow | null> {
        if (db) {
          const rows = await db
            .select()
            .from(workspaceSkills)
            .where(and(eq(workspaceSkills.slug, slug), eq(workspaceSkills.workspaceId, workspaceId)))
            .limit(1);
          return rows[0] ?? null;
        }
        return getBucket(workspaceId).workspaceSkills.find((s) => s.slug === slug) ?? null;
      },
      async upsert(
        input: Omit<MemoryWorkspaceSkillRow, "id" | "workspaceId" | "createdAt"> & { id?: string }
      ): Promise<MemoryWorkspaceSkillRow> {
        const existing = await this.getBySlug(input.slug);
        if (existing) {
          if (db) {
            await db
              .update(workspaceSkills)
              .set({
                name: input.name,
                description: input.description,
                category: input.category,
                sourceType: input.sourceType,
                sourceRef: input.sourceRef,
                skillMarkdown: input.skillMarkdown,
                requiredToolsJson: input.requiredToolsJson,
                securityStatus: input.securityStatus,
                version: input.version,
              })
              .where(and(eq(workspaceSkills.id, existing.id), eq(workspaceSkills.workspaceId, workspaceId)));
            return { ...existing, ...input, id: existing.id };
          }
          Object.assign(existing, input, { id: existing.id });
          return existing;
        }
        const created: MemoryWorkspaceSkillRow = {
          id: input.id || `skl-${crypto.randomBytes(4).toString("hex")}`,
          workspaceId,
          slug: input.slug,
          name: input.name,
          description: input.description,
          category: input.category,
          sourceType: input.sourceType,
          sourceRef: input.sourceRef,
          skillMarkdown: input.skillMarkdown,
          requiredToolsJson: input.requiredToolsJson,
          securityStatus: input.securityStatus,
          version: input.version,
          createdAt: new Date(),
        };
        if (db) {
          await db.insert(workspaceSkills).values(created);
          return created;
        }
        getBucket(workspaceId).workspaceSkills.unshift(created);
        return created;
      },
      async update(
        id: string,
        patch: Partial<
          Pick<
            MemoryWorkspaceSkillRow,
            "name" | "description" | "category" | "skillMarkdown" | "requiredToolsJson" | "securityStatus" | "version"
          >
        >
      ): Promise<MemoryWorkspaceSkillRow | null> {
        if (db) {
          await db
            .update(workspaceSkills)
            .set(patch)
            .where(and(eq(workspaceSkills.id, id), eq(workspaceSkills.workspaceId, workspaceId)));
          return this.getById(id);
        }
        const s = getBucket(workspaceId).workspaceSkills.find((x) => x.id === id);
        if (!s) return null;
        Object.assign(s, patch);
        return s;
      },
      async remove(id: string): Promise<boolean> {
        if (db) {
          await db
            .delete(workspaceSkills)
            .where(and(eq(workspaceSkills.id, id), eq(workspaceSkills.workspaceId, workspaceId)));
          return true;
        }
        const b = getBucket(workspaceId);
        b.workspaceSkills = b.workspaceSkills.filter((x) => x.id !== id);
        b.agentSkills = b.agentSkills.filter((a) => a.skillId !== id);
        return true;
      },
    },

    agentSkills: {
      async listAll(): Promise<MemoryAgentSkillRow[]> {
        if (db) {
          return db.select().from(agentSkills).where(eq(agentSkills.workspaceId, workspaceId));
        }
        return [...getBucket(workspaceId).agentSkills];
      },
      async listByAgent(agentId: string): Promise<MemoryAgentSkillRow[]> {
        if (db) {
          return db
            .select()
            .from(agentSkills)
            .where(and(eq(agentSkills.workspaceId, workspaceId), eq(agentSkills.agentId, agentId)));
        }
        return getBucket(workspaceId).agentSkills.filter((a) => a.agentId === agentId);
      },
      async setAssignment(agentId: string, skillId: string, enabled: boolean): Promise<MemoryAgentSkillRow> {
        const list = await this.listByAgent(agentId);
        const existing = list.find((a) => a.skillId === skillId);
        if (existing) {
          if (db) {
            await db
              .update(agentSkills)
              .set({ enabled })
              .where(and(eq(agentSkills.id, existing.id), eq(agentSkills.workspaceId, workspaceId)));
            return { ...existing, enabled };
          }
          existing.enabled = enabled;
          return existing;
        }
        const created: MemoryAgentSkillRow = {
          id: `askl-${crypto.randomBytes(4).toString("hex")}`,
          workspaceId,
          agentId,
          skillId,
          enabled,
          assignedAt: new Date(),
        };
        if (db) {
          await db.insert(agentSkills).values(created);
          return created;
        }
        getBucket(workspaceId).agentSkills.push(created);
        return created;
      },
      async removeAssignment(agentId: string, skillId: string): Promise<void> {
        if (db) {
          await db
            .delete(agentSkills)
            .where(
              and(
                eq(agentSkills.workspaceId, workspaceId),
                eq(agentSkills.agentId, agentId),
                eq(agentSkills.skillId, skillId)
              )
            );
          return;
        }
        const b = getBucket(workspaceId);
        b.agentSkills = b.agentSkills.filter(
          (a) => !(a.agentId === agentId && a.skillId === skillId)
        );
      },
    },
  };
}

/**
 * Resolves a Discord Guild ID -> verified workspaceId for the 24/7 Discord Bot.
 * Unlinked or disconnected guilds return null and are strictly rejected.
 */
export async function resolveWorkspaceIdByGuildId(guildId: string): Promise<string | null> {
  if (!guildId) return null;
  const db = getMysqlDb();
  if (db) {
    const rows = await db
      .select({ workspaceId: discordConnections.workspaceId, connected: discordConnections.connected })
      .from(discordConnections)
      .where(eq(discordConnections.guildId, guildId))
      .limit(1);
    if (!rows[0] || !rows[0].connected) return null;
    return rows[0].workspaceId;
  }
  for (const [wsId, bucket] of getFallbackMap().entries()) {
    const match = bucket.discordConnections.find((d) => d.guildId === guildId && d.connected);
    if (match) return wsId;
  }
  return null;
}
