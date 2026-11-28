export type AgentStatus = "working" | "idle" | "stuck" | "stopped";
export type HealthStatus = "green" | "yellow" | "red";
export type AgentLevel = "Junior" | "Senior" | "Lead";
/** Model ids from the old hardcoded dropdown (still valid on existing agents). */
export type LegacyModelId =
  | "claude-sonnet-4"
  | "claude-sonnet-4-6"
  | "claude-opus-4"
  | "gpt-4.1"
  | "gpt-5-codex"
  | "gemini-2.5-pro"
  | "claude-haiku-3.5";
/** Any model id discovered live from a connected provider. */
export type ModelId = LegacyModelId | (string & {});

export type AIProviderId = "anthropic" | "openai" | "google" | "elevenlabs" | "deepgram" | "cartesia";
export type VoiceProviderId = "elevenlabs" | "deepgram" | "cartesia" | "openai";
export type JarvisVoiceMode = "off" | "browser" | "platform" | "byok";

export interface JarvisVoicePrefs {
  mode: JarvisVoiceMode;
  provider: VoiceProviderId;
  voiceId: string;
  speed: number;
  urduVoiceId?: string;
  autoLanguage?: boolean;
  listenLang?: string;
  autoSpeak?: boolean;
}
export type AIAuthMethod = "api_key" | "cli_oauth";
export type CLISessionStatus = "connected" | "expiring_soon" | "disconnected";
export type CredentialSource = "auto" | "api_key" | "cli_session";

export interface AIProviderConnection {
  id: string;
  providerId: AIProviderId;
  name: string; // "Anthropic Claude", "OpenAI Codex", "Google Gemini"
  providerName?: string;
  cliCommand: string; // "claude", "codex login --device-auth", "gemini"
  authMethod: AIAuthMethod;
  status: CLISessionStatus;
  cliSessionStatus?: CLISessionStatus;
  apiKeyMasked?: string;
  accountEmail?: string;
  subscriptionPlan?: string;
  connectedAt: string;
  expiresAt: string;
  sessionExpiresAt?: string;
  lastUsed: string;
  lastValidatedAt?: string;
}

export type ApprovalRisk = "green" | "yellow" | "red";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "questioned";
export type KanbanColumn = "backlog" | "in_progress" | "in_review" | "done";
export type TeamRole = "Owner" | "Admin" | "Approver" | "Viewer";

export interface Company {
  id: string;
  name: string;
  plan: "Free" | "Pro" | "Team";
  monthlyBudgetUsd: number;
  monthToDateUsd: number;
  todayTokens: number;
  todayTokenLimit: number;
  storageUsedGb: number;
  storageQuotaGb: number;
  activeSandboxes: number;
  maxSandboxes: number;
  discordConnected: boolean;
  discordServer: string;
  githubOrg: string;
  emergencyPaused: boolean;
  template: "Web Agency" | "App Studio" | "Startup";
}

export interface Department {
  id: string;
  name: string;
  purpose: string;
  health: HealthStatus;
  monthlyBudgetUsd: number;
  /** Month-to-date spend from usage logs; null when the server has not reported it. */
  spentUsd: number | null;
  tokenLimit: number;
  /** Tokens used today from usage logs; null when unknown. */
  tokensUsed: number | null;
  leadAgentId: string;
  roomColor: string;
  paused: boolean;
  performanceHistory: { day: string; score: number; tasks: number; tokensK: number }[];
}

export interface AgentBrief {
  purpose: string;
  job: string;
  kpis: string[];
  boundaries: string[];
}

export interface AgentMemoryItem {
  id: string;
  key: string;
  value: string;
  updatedAt: string;
}

export interface AgentVersion {
  version: string;
  date: string;
  summary: string;
  score: number;
  active: boolean;
}

export interface FirewallPolicy {
  allowedRepos: string[];
  networkAccess: "Restricted (Allowlist)" | "Sandbox Only" | "Read-Only External";
  canMergeMain: boolean;
  canDeployProd: boolean;
  maxFilesPerPr: number;
  piiRedaction: boolean;
}

export interface TaskReplayStep {
  id: string;
  timestamp: string;
  action: string;
  tool: string;
  status: "ok" | "warn" | "error";
  tokens: number;
  detail: string;
}

export interface Agent {
  id: string;
  name: string;
  role: string;
  avatarInitials: string;
  avatarColor: string;
  departmentId: string;
  status: AgentStatus;
  model: ModelId;
  level: AgentLevel;
  credentialSource: CredentialSource;
  score: number | null; // 0-100 from HR evaluation; null = not evaluated yet
  /** Metrics below come from server usage logs / sandbox runs; null means "not reported" (render as —). */
  tokensUsed: number | null;
  tokenLimit: number;
  costTodayUsd: number | null;
  runtimeHours: number | null;
  tasksCompleted: number | null;
  cacheHitRate: number | null; // percentage
  currentTask: string;
  currentProjectId?: string;
  needsTraining: boolean;
  hrSummary: string;
  hrRecommendations: string[];
  brief: AgentBrief;
  tools: string[];
  memory: AgentMemoryItem[];
  versions: AgentVersion[];
  /** null until the server exposes the agent firewall policy. */
  firewall: FirewallPolicy | null;
  history: { id: string; title: string; date: string; outcome: "passed" | "failed" | "in_progress"; tokens: number }[];
  replayTimeline: TaskReplayStep[];
  deskSlot: number;
}

export interface TaskQualityGateStatus {
  lint: { passed: boolean; summary: string };
  typecheck: { passed: boolean; summary: string };
  test: { passed: boolean; summary: string };
  security?: { passed: boolean; summary: string };
  overall: "pending" | "passed" | "failed";
  updatedAt: string;
}

export interface KanbanTask {
  id: string;
  projectId: string;
  title: string;
  description: string;
  column: KanbanColumn;
  assigneeAgentId: string;
  priority: "low" | "medium" | "high" | "critical";
  branchName?: string;
  prNumber?: number;
  prUrl?: string;
  qualityGateStatus?: TaskQualityGateStatus;
  evidenceIds?: string[];
  updatedAt: string;
}

export type SandboxRunStatus =
  | "provisioning"
  | "cloning"
  | "running"
  | "verifying"
  | "cleaning_up"
  | "completed"
  | "failed";

export interface SandboxRunSummary {
  id: string;
  taskId: string;
  projectId: string;
  agentId: string;
  containerId: string | null;
  mode: "docker" | "local_fallback";
  status: SandboxRunStatus;
  branchName: string | null;
  diskUsedMb: number;
  exitSummary: string | null;
  startedAt: string;
  destroyedAt: string | null;
}

export interface GitHubInstallationSummary {
  id: string;
  installationId: string;
  org: string;
  accountType: string;
  status: "active" | "suspended" | "disconnected";
  connectedRepos: {
    id: string;
    fullName: string;
    defaultBranch: string;
    private: boolean;
  }[];
  updatedAt: string;
}

export interface DiscordConnectionSummary {
  id: string;
  guildId: string;
  guildName: string;
  approvalsChannelId: string | null;
  updatesChannelId: string | null;
  jarvisChannelId: string | null;
  connected: boolean;
  lastHeartbeatAt: string | null;
}

export type SkillCategory = "engineering" | "qa" | "security" | "devops" | "design" | "custom";
export type SkillSourceType = "marketplace" | "github_url" | "cli_command" | "custom";
export type SkillSecurityStatus = "verified" | "review_required" | "blocked";

export interface WorkspaceSkillSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: SkillCategory;
  sourceType: SkillSourceType;
  sourceRef: string | null;
  skillMarkdown: string;
  requiredTools: string[];
  securityStatus: SkillSecurityStatus;
  version: string;
  assignedAgentIds: string[];
  createdAt: string;
}

export interface PullRequest {
  number: number;
  title: string;
  authorAgentId: string;
  branch: string;
  status: "open" | "merged" | "changes_requested";
  additions: number;
  deletions: number;
  testsPassed: boolean;
  lintPassed: boolean;
  securityPassed: boolean;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  departmentIds: string[];
  status: "active" | "blocked" | "completed";
  repo: string;
  branch: string;
  /** Derived from done/total kanban tasks; null when the project has no tasks. */
  progress: number | null;
  qualityGates: {
    tests: { passed: boolean; summary: string };
    lint: { passed: boolean; summary: string };
    security: { passed: boolean; summary: string };
  };
  pullRequests: PullRequest[];
}

export interface ApprovalItem {
  id: string;
  title: string;
  agentId: string;
  departmentId: string;
  risk: ApprovalRisk;
  status: ApprovalStatus;
  what: string;
  why: string;
  benefit: string;
  riskDetail: string;
  costEstimate: string;
  source: {
    system: "GitHub PR" | "Terraform Plan" | "OAuth Scope" | "FinOps Policy" | "Design Kit CI";
    reference: string;
    href?: string;
  };
  evidence: string[];
  createdAt: string;
  expiresAt: string;
  bundleGroup?: string;
  rejectionReason?: string;
  ownerQuestion?: string;
  editedNotes?: string;
}

export interface UsageDay {
  date: string;
  tokens: number;
  costUsd: number;
  byDepartment: Record<string, number>;
  byModel: Record<ModelId, number>;
  byAuthMethod?: { api_key: number; cli_oauth: number };
}

export interface TrainingRequest {
  id: string;
  agentId: string;
  proposedBy: "Jarvis (CEO)" | "HR Evaluator";
  title: string;
  reason: string;
  beforeScore: number;
  afterScore: number;
  status: "pending" | "running" | "approved" | "rolled_back";
  versionFrom: string;
  versionTo: string;
  createdAt: string;
  proposedChanges: string[];
  goldenTasks: { name: string; before: "pass" | "fail"; after: "pass" | "fail" }[];
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  category: "Coding Standards" | "Architecture" | "Project Memory" | "Runbooks" | "Brand & UX";
  departmentId?: string;
  updatedAt: string;
  sizeKb: number;
  author: string;
  summary: string;
  content: string;
}

export interface Connector {
  id: string;
  name: string;
  category: "Code" | "Chat" | "Planning" | "Design" | "Data";
  connected: boolean;
  accountLabel: string;
  lastSync: string;
  permissions: string[];
  checklistApproved: boolean;
  description: string;
}

export interface AlertItem {
  id: string;
  severity: "critical" | "warning" | "info";
  category: "stuck_agent" | "budget_limit" | "quality_failure" | "security";
  title: string;
  description: string;
  agentId?: string;
  departmentId?: string;
  createdAt: string;
  resolved: boolean;
}

export interface ActivityItem {
  id: string;
  type: "pr" | "approval" | "agent_state" | "training" | "deploy" | "budget" | "question";
  actor: string;
  message: string;
  departmentId?: string;
  agentId?: string;
  timestamp: string;
  severity?: "normal" | "warn" | "danger" | "success";
}

export interface HumanQuestion {
  id: string;
  agentId: string;
  projectId?: string;
  taskId?: string | null;
  question: string;
  context: string;
  options?: string[];
  askedAt: string;
  status: "open" | "answered";
  answer?: string;
  answeredBy?: string;
  answeredAt?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  approvedBy: string;
  channel: "Dashboard" | "Discord" | "API" | "System";
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: TeamRole;
  twoFactorEnabled: boolean;
  lastActive: string;
}

export interface Invoice {
  id: string;
  date: string;
  amountUsd: number;
  status: "Paid" | "Upcoming";
  plan: string;
}

export interface DiscordChannel {
  id: string;
  name: string;
  purpose: string;
  activeAgents: number;
  messages: {
    id: string;
    author: string;
    isBot: boolean;
    timestamp: string;
    content: string;
    approvalId?: string;
    risk?: ApprovalRisk;
  }[];
}

export interface JarvisMessage {
  id: string;
  sender: "jarvis" | "user";
  text: string;
  timestamp: string;
  actionLink?: { label: string; href: string };
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant?: "default" | "success" | "warning" | "destructive";
}
