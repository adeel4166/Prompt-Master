import {
  mysqlTable,
  varchar,
  text,
  longtext,
  int,
  double,
  boolean,
  json,
  mysqlEnum,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
} from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
import type { AgentMemoryItem } from "@/lib/types";

export interface PromptConfig5Layer {
  layer1Identity: string;
  layer2Purpose: string;
  layer3JobAndKpis: { job: string; kpis: string[] };
  layer4Boundaries: string[];
  layer5ToolsAndRuntime: string[];
}

export interface ApprovalPayloadJson {
  what: string;
  why: string;
  benefit: string;
  riskDetail: string;
  cost: string;
  editedNotes?: string;
  rejectionReason?: string;
  ownerQuestion?: string;
  bundleGroup?: string;
}

export interface ApprovalSourceJson {
  evidence: string[];
  channel?: "Dashboard" | "Discord" | "API";
  system?: "GitHub PR" | "Terraform Plan" | "OAuth Scope" | "FinOps Policy" | "Design Kit CI";
  reference?: string;
  href?: string;
  repoFullName?: string;
  prNumber?: number;
  taskId?: string;
  branchName?: string;
}

export interface ConnectedRepoJson {
  id: string;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  permissions?: Record<string, string>;
}

export interface TaskQualityGateStatusJson {
  lint: { passed: boolean; summary: string };
  typecheck: { passed: boolean; summary: string };
  test: { passed: boolean; summary: string };
  security?: { passed: boolean; summary: string };
  overall: "pending" | "passed" | "failed";
  updatedAt: string;
}

export interface ProjectQualityGatesJson {
  tests: { passed: boolean; summary: string };
  lint: { passed: boolean; summary: string };
  security: { passed: boolean; summary: string };
}

export interface JarvisVoicePrefsJson {
  /** off = text only, browser = free on-device speech, platform = built-in neural voice, byok = own TTS key. */
  mode: "off" | "browser" | "platform" | "byok";
  provider: "elevenlabs" | "deepgram" | "cartesia" | "openai";
  /** Voice used for English / Latin-script replies. */
  voiceId: string;
  speed: number;
  /** Voice used when Jarvis replies in Urdu (Arabic script). */
  urduVoiceId?: string;
  /** Pick the voice from the reply's language (Urdu, Hindi, Arabic...) instead of always using voiceId. */
  autoLanguage?: boolean;
  /** BCP-47 language the microphone listens in (e.g. en-US, ur-PK). */
  listenLang?: string;
  /** Play replies aloud automatically. */
  autoSpeak?: boolean;
}

/** One model a connected provider actually exposes to this workspace (live discovery or verified CLI catalog). */
export interface DiscoveredModelJson {
  id: string;
  displayName: string;
  provider: "claude" | "gemini" | "codex";
  authMode: "cli_oauth" | "api_key";
  contextWindow: number | null;
  tier: "flagship" | "balanced" | "fast";
  source: "live_api" | "cli_subscription";
  description?: string;
}

export interface QuotaWindowJson {
  /** 0-100 */
  utilization: number;
  resetsAt: string | null;
}

/** Last live plan-quota reading for a provider connection. */
export interface QuotaSnapshotJson {
  status: "ok" | "unavailable" | "not_supported";
  source: string;
  planLabel: string | null;
  fiveHour: QuotaWindowJson | null;
  sevenDay: QuotaWindowJson | null;
  scoped: { label: string; utilization: number; resetsAt: string | null }[];
  error: string | null;
  fetchedAt: string;
}

/** Smart routing & auto-fallback rules (per workspace). */
export interface RoutingRulesJson {
  autoFallback: {
    enabled: boolean;
    /** Switch when the primary provider's 5H session usage reaches this %. */
    thresholdPct: number;
    fallbackModel: string | null;
    /** Critical-priority work always stays on the agent's own model. */
    exemptCritical: boolean;
  };
  complexityRouting: {
    enabled: boolean;
    /** Model used for simple / low-priority tasks. */
    simpleModel: string | null;
    /** Model used for critical / complex tasks. */
    complexModel: string | null;
  };
  updatedAt: string | null;
}

export const workspaces = mysqlTable("workspaces", {
  id: varchar("id", { length: 36 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  plan: mysqlEnum("plan", ["Free", "Pro", "Team"]).notNull().default("Team"),
  subscriptionStatus: mysqlEnum("subscription_status", ["active", "trialing", "past_due", "expired"])
    .notNull()
    .default("active"),
  billingCycle: mysqlEnum("billing_cycle", ["monthly", "yearly"]).notNull().default("monthly"),
  planExpiresAt: timestamp("plan_expires_at"),
  status: mysqlEnum("status", ["active", "suspended", "paused"]).notNull().default("active"),
  companyPaused: boolean("company_paused").notNull().default(false),
  monthlyBudgetUsd: double("monthly_budget_usd").notNull().default(1200),
  dailyTokenLimit: int("daily_token_limit").notNull().default(5_000_000),
  storageUsedGb: double("storage_used_gb").notNull().default(0.2),
  storageQuotaGb: double("storage_quota_gb").notNull().default(100),
  maxAgents: int("max_agents").notNull().default(60),
  monthlySandboxCap: int("monthly_sandbox_cap").notNull().default(500),
  onboardingCompleted: boolean("onboarding_completed").notNull().default(true),
  builtInVoiceOverride: mysqlEnum("built_in_voice_override", ["inherit", "enabled", "disabled"])
    .notNull()
    .default("inherit"),
  builtInVoiceCharsUsed: int("built_in_voice_chars_used").notNull().default(0),
  jarvisVoicePrefs: json("jarvis_voice_prefs").$type<JarvisVoicePrefsJson | null>(),
  notificationSettings: json("notification_settings").$type<Record<string, Record<string, boolean>> | null>(),
  routingRulesJson: json("routing_rules_json").$type<RoutingRulesJson | null>(),
  /** Model Jarvis thinks with (null = best balanced model of the first connected provider). */
  jarvisModel: varchar("jarvis_model", { length: 64 }),
  githubOrg: varchar("github_org", { length: 120 }).notNull().default(""),
  template: mysqlEnum("template", ["Web Agency", "App Studio", "Startup"]).notNull().default("Startup"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const users = mysqlTable(
  "users",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    email: varchar("email", { length: 191 }).notNull(),
    passwordHash: varchar("password_hash", { length: 255 }).notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    totpSecretEncrypted: text("totp_secret_encrypted"),
    totpEnabled: boolean("totp_enabled").notNull().default(false),
    isSuperAdmin: boolean("is_super_admin").notNull().default(false),
    status: mysqlEnum("status", ["active", "banned"]).notNull().default("active"),
    lastLoginAt: timestamp("last_login_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("users_email_uniq").on(t.email)]
);

export const workspaceMembers = mysqlTable(
  "workspace_members",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: mysqlEnum("role", ["Owner", "Admin", "Approver", "Viewer"]).notNull().default("Owner"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("wm_workspace_idx").on(t.workspaceId),
    uniqueIndex("wm_workspace_user_uniq").on(t.workspaceId, t.userId),
  ]
);

export const sessions = mysqlTable(
  "sessions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 128 }).notNull(),
    twoFactorVerified: boolean("two_factor_verified").notNull().default(false),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("sessions_workspace_idx").on(t.workspaceId),
    uniqueIndex("sessions_token_hash_uniq").on(t.tokenHash),
  ]
);

export const aiProviderConnections = mysqlTable(
  "ai_provider_connections",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    provider: mysqlEnum("provider", [
      "anthropic",
      "openai",
      "google",
      "elevenlabs",
      "deepgram",
      "cartesia",
    ]).notNull(),
    authMethod: mysqlEnum("auth_method", ["api_key", "cli_oauth"]).notNull().default("api_key"),
    /** AES-256-GCM encrypted API key OR encrypted CLI OAuth session metadata JSON (AAD-bound to workspace_id) */
    encryptedSecret: text("encrypted_secret"),
    maskedPreview: varchar("masked_preview", { length: 120 }),
    accountEmail: varchar("account_email", { length: 191 }),
    subscriptionPlan: varchar("subscription_plan", { length: 120 }),
    cliSessionStatus: mysqlEnum("cli_session_status", ["connected", "expiring_soon", "disconnected"])
      .notNull()
      .default("disconnected"),
    expiresAt: timestamp("expires_at"),
    discoveredModelsJson: json("discovered_models_json").$type<DiscoveredModelJson[] | null>(),
    modelsSyncedAt: timestamp("models_synced_at"),
    quotaSnapshotJson: json("quota_snapshot_json").$type<QuotaSnapshotJson | null>(),
    lastSyncedAt: timestamp("last_synced_at"),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("aipc_workspace_idx").on(t.workspaceId),
    uniqueIndex("aipc_workspace_provider_uniq").on(t.workspaceId, t.provider),
  ]
);

export const departments = mysqlTable(
  "departments",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    purpose: text("purpose").notNull(),
    paused: boolean("paused").notNull().default(false),
    dailyTokenLimit: int("daily_token_limit").notNull().default(900_000),
    monthlyBudgetUsd: double("monthly_budget_usd").notNull().default(300),
    roomColor: varchar("room_color", { length: 32 }).notNull().default("indigo"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("departments_workspace_idx").on(t.workspaceId)]
);

export const agents = mysqlTable(
  "agents",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    departmentId: varchar("department_id", { length: 36 })
      .notNull()
      .references(() => departments.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    role: varchar("role", { length: 120 }).notNull(),
    model: varchar("model", { length: 64 }).notNull(),
    credentialSource: mysqlEnum("credential_source", ["auto", "api_key", "cli_session"]).notNull().default("auto"),
    level: mysqlEnum("level", ["Junior", "Senior", "Lead"]).notNull().default("Senior"),
    status: mysqlEnum("status", ["working", "idle", "stuck", "stopped"]).notNull().default("idle"),
    dailyTokenLimit: int("daily_token_limit").notNull().default(450_000),
    score: int("score"),
    promptConfig5Layer: json("prompt_config_5_layer").$type<PromptConfig5Layer>().notNull(),
    memory: json("memory").$type<AgentMemoryItem[]>().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("agents_workspace_idx").on(t.workspaceId),
    index("agents_workspace_dept_idx").on(t.workspaceId, t.departmentId),
  ]
);

export const agentVersions = mysqlTable(
  "agent_versions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 })
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    version: varchar("version", { length: 32 }).notNull(),
    summary: text("summary").notNull(),
    score: int("score"),
    snapshotJson: json("snapshot_json").$type<{ model: string; promptConfig5Layer: PromptConfig5Layer }>().notNull(),
    active: boolean("active").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("av_workspace_idx").on(t.workspaceId),
    index("av_workspace_agent_idx").on(t.workspaceId, t.agentId),
  ]
);

export const firewallPolicies = mysqlTable(
  "firewall_policies",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 })
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    toolsAllow: json("tools_allow").$type<string[]>().notNull(),
    toolsHold: json("tools_hold").$type<string[]>().notNull(),
    toolsDeny: json("tools_deny").$type<string[]>().notNull(),
    domainAllowlist: json("domain_allowlist").$type<string[]>().notNull(),
    stepsPerRun: int("steps_per_run").notNull().default(25),
    tokensPerRun: int("tokens_per_run").notNull().default(120_000),
    runsPerHour: int("runs_per_hour").notNull().default(30),
  },
  (t) => [
    index("fp_workspace_idx").on(t.workspaceId),
    uniqueIndex("fp_workspace_agent_uniq").on(t.workspaceId, t.agentId),
  ]
);

export const approvalRequests = mysqlTable(
  "approval_requests",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    departmentId: varchar("department_id", { length: 36 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    risk: mysqlEnum("risk", ["green", "yellow", "red"]).notNull(),
    status: mysqlEnum("status", ["pending", "approved", "rejected", "questioned"]).notNull().default("pending"),
    payload: json("payload").$type<ApprovalPayloadJson>().notNull(),
    source: json("source").$type<ApprovalSourceJson>().notNull(),
    twoFactorVerified: boolean("two_factor_verified").notNull().default(false),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("ar_workspace_idx").on(t.workspaceId)]
);

export const usageLogs = mysqlTable(
  "usage_logs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    departmentId: varchar("department_id", { length: 36 }).notNull(),
    authMethod: mysqlEnum("auth_method", ["api_key", "cli_oauth"]).notNull(),
    model: varchar("model", { length: 64 }).notNull(),
    inputTokens: int("input_tokens").notNull().default(0),
    outputTokens: int("output_tokens").notNull().default(0),
    cachedTokens: int("cached_tokens").notNull().default(0),
    costUsd: double("cost_usd").notNull().default(0),
    runtimeMs: int("runtime_ms").notNull().default(0),
    projectId: varchar("project_id", { length: 36 }),
    taskId: varchar("task_id", { length: 36 }),
    status: mysqlEnum("status", ["ok", "failed"]).notNull().default("ok"),
    errorCode: varchar("error_code", { length: 48 }),
    routedFrom: varchar("routed_from", { length: 64 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("ul_workspace_idx").on(t.workspaceId),
    index("ul_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ]
);

export const alerts = mysqlTable(
  "alerts",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }),
    severity: mysqlEnum("severity", ["critical", "warning", "info"]).notNull().default("warning"),
    category: varchar("category", { length: 64 }).notNull().default("security"),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description").notNull(),
    resolved: boolean("resolved").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("alerts_workspace_idx").on(t.workspaceId)]
);

/**
 * APPEND-ONLY IMMUTABLE AUDIT LOG
 * Enforced in application layer via withWorkspaceScope (insert/select only)
 * AND at MySQL 8 layer via BEFORE UPDATE / BEFORE DELETE triggers.
 */
export const auditLogs = mysqlTable(
  "audit_logs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    actor: varchar("actor", { length: 120 }).notNull(),
    action: varchar("action", { length: 160 }).notNull(),
    target: varchar("target", { length: 255 }).notNull(),
    metadata: json("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("al_workspace_idx").on(t.workspaceId),
    index("al_workspace_created_idx").on(t.workspaceId, t.createdAt),
  ]
);

/**
 * PHASE 1: GITHUB APP INSTALLATIONS (Tenant-Scoped)
 * Fine-grained installation token is encrypted with AES-256-GCM bound to workspace_id AAD.
 */
export const githubInstallations = mysqlTable(
  "github_installations",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    installationId: varchar("installation_id", { length: 64 }).notNull(),
    org: varchar("org", { length: 120 }).notNull(),
    accountType: varchar("account_type", { length: 32 }).notNull().default("Organization"),
    encryptedToken: text("encrypted_token").notNull(),
    tokenExpiresAt: timestamp("token_expires_at"),
    connectedRepos: json("connected_repos").$type<ConnectedRepoJson[]>().notNull(),
    permissionsJson: json("permissions_json").$type<Record<string, string>>(),
    status: mysqlEnum("status", ["active", "suspended", "disconnected"]).notNull().default("active"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("gi_workspace_idx").on(t.workspaceId),
    uniqueIndex("gi_workspace_org_uniq").on(t.workspaceId, t.org),
  ]
);

/**
 * PHASE 1: PROJECTS (Tenant-Scoped)
 */
export const projects = mysqlTable(
  "projects",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description").notNull(),
    repoFullName: varchar("repo_full_name", { length: 200 }).notNull(),
    defaultBranch: varchar("default_branch", { length: 80 }).notNull().default("main"),
    status: mysqlEnum("status", ["active", "blocked", "completed"]).notNull().default("active"),
    storageMb: double("storage_mb").notNull().default(0),
    departmentIds: json("department_ids").$type<string[]>().notNull(),
    qualityGates: json("quality_gates").$type<ProjectQualityGatesJson>().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("projects_workspace_idx").on(t.workspaceId),
    index("projects_workspace_repo_idx").on(t.workspaceId, t.repoFullName),
  ]
);

/**
 * PHASE 1: PROJECT TASKS / KANBAN (Tenant-Scoped)
 */
export const projectTasks = mysqlTable(
  "project_tasks",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: varchar("project_id", { length: 36 })
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description").notNull(),
    kanbanStage: mysqlEnum("kanban_stage", ["backlog", "in_progress", "in_review", "done"])
      .notNull()
      .default("backlog"),
    priority: mysqlEnum("priority", ["low", "medium", "high", "critical"]).notNull().default("medium"),
    assignedAgentId: varchar("assigned_agent_id", { length: 36 }),
    branchName: varchar("branch_name", { length: 120 }),
    prNumber: int("pr_number"),
    prUrl: varchar("pr_url", { length: 512 }),
    qualityGateStatus: json("quality_gate_status").$type<TaskQualityGateStatusJson>(),
    evidenceIds: json("evidence_ids").$type<string[]>().notNull(),
    reworkCount: int("rework_count").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("pt_workspace_idx").on(t.workspaceId),
    index("pt_workspace_project_idx").on(t.workspaceId, t.projectId),
  ]
);

/**
 * PHASE 1: EPHEMERAL CLOUD SANDBOX RUNS (Tenant-Scoped)
 */
export const sandboxRuns = mysqlTable(
  "sandbox_runs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    taskId: varchar("task_id", { length: 36 }).notNull(),
    projectId: varchar("project_id", { length: 36 }).notNull(),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    containerId: varchar("container_id", { length: 128 }),
    mode: mysqlEnum("mode", ["docker", "local_fallback"]).notNull().default("local_fallback"),
    status: mysqlEnum("status", [
      "provisioning",
      "cloning",
      "running",
      "verifying",
      "cleaning_up",
      "completed",
      "failed",
    ])
      .notNull()
      .default("provisioning"),
    branchName: varchar("branch_name", { length: 120 }),
    diskUsedMb: double("disk_used_mb").notNull().default(0),
    exitSummary: text("exit_summary"),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    destroyedAt: timestamp("destroyed_at"),
  },
  (t) => [
    index("sr_workspace_idx").on(t.workspaceId),
    index("sr_workspace_status_idx").on(t.workspaceId, t.status),
    index("sr_workspace_task_idx").on(t.workspaceId, t.taskId),
  ]
);

/**
 * PHASE 2: 24/7 DISCORD CONTROL PLANE CONNECTIONS (Tenant-Scoped)
 */
export const discordConnections = mysqlTable(
  "discord_connections",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    guildId: varchar("guild_id", { length: 64 }).notNull(),
    guildName: varchar("guild_name", { length: 160 }).notNull(),
    clientId: varchar("client_id", { length: 64 }),
    encryptedBotToken: text("encrypted_bot_token"),
    approvalsChannelId: varchar("approvals_channel_id", { length: 64 }),
    updatesChannelId: varchar("updates_channel_id", { length: 64 }),
    jarvisChannelId: varchar("jarvis_channel_id", { length: 64 }),
    connected: boolean("connected").notNull().default(true),
    lastHeartbeatAt: timestamp("last_heartbeat_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("dc_workspace_idx").on(t.workspaceId),
    uniqueIndex("dc_guild_uniq").on(t.guildId),
  ]
);

/**
 * PHASE 2: HUMAN QUESTIONS INBOX (Tenant-Scoped)
 */
export const humanQuestions = mysqlTable(
  "human_questions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    taskId: varchar("task_id", { length: 36 }),
    question: text("question").notNull(),
    context: text("context").notNull(),
    optionsJson: json("options_json").$type<string[] | null>(),
    answer: text("answer"),
    status: mysqlEnum("status", ["pending", "answered"]).notNull().default("pending"),
    answeredBy: varchar("answered_by", { length: 120 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    answeredAt: timestamp("answered_at"),
  },
  (t) => [
    index("hq_workspace_idx").on(t.workspaceId),
    index("hq_workspace_status_idx").on(t.workspaceId, t.status),
  ]
);

/**
 * PHASE 3: HR EVALUATIONS (Tenant-Scoped)
 */
export const hrEvaluations = mysqlTable(
  "hr_evaluations",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    score: int("score").notNull(),
    acceptedRate: double("accepted_rate").notNull().default(0.85),
    reworkRate: double("rework_rate").notNull().default(0.1),
    verifiedClaimRate: double("verified_claim_rate").notNull().default(0.95),
    avgTokensPerTask: int("avg_tokens_per_task").notNull().default(24000),
    stuckMinutes: int("stuck_minutes").notNull().default(0),
    needsTraining: boolean("needs_training").notNull().default(false),
    recommendationsJson: json("recommendations_json").$type<string[]>().notNull(),
    evaluatedAt: timestamp("evaluated_at").defaultNow().notNull(),
  },
  (t) => [
    index("hre_workspace_idx").on(t.workspaceId),
    index("hre_workspace_agent_idx").on(t.workspaceId, t.agentId),
  ]
);

/**
 * PHASE 3: GOLDEN TASKS & GOLDEN TASK RUNS (Tenant-Scoped)
 */
export const goldenTasks = mysqlTable(
  "golden_tasks",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 120 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    promptInput: text("prompt_input").notNull(),
    expectedCriteriaJson: json("expected_criteria_json").$type<string[]>().notNull(),
    weight: double("weight").notNull().default(1.0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("gt_workspace_idx").on(t.workspaceId)]
);

export interface GoldenTaskRunDetail {
  taskId: string;
  title: string;
  before: "pass" | "fail";
  after: "pass" | "fail";
  weight: number;
}

export const goldenTaskRuns = mysqlTable(
  "golden_task_runs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    versionId: varchar("version_id", { length: 36 }),
    baselineScore: double("baseline_score").notNull(),
    candidateScore: double("candidate_score").notNull(),
    passed: boolean("passed").notNull(),
    detailsJson: json("details_json").$type<GoldenTaskRunDetail[]>().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("gtr_workspace_idx").on(t.workspaceId),
    index("gtr_workspace_agent_idx").on(t.workspaceId, t.agentId),
  ]
);

/**
 * PHASE 3: TRAINING PROPOSALS (Tenant-Scoped)
 */
export interface ProposedPromptPatchJson {
  versionFrom: string;
  versionTo: string;
  proposedChanges: string[];
  addedBoundaries?: string[];
  addedKpis?: string[];
  goldenTasks?: { name: string; before: "pass" | "fail"; after: "pass" | "fail" }[];
  regressionBlocked?: boolean;
}

export const trainingProposals = mysqlTable(
  "training_proposals",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 }).notNull(),
    proposedBy: mysqlEnum("proposed_by", ["jarvis", "hr_agent"]).notNull().default("hr_agent"),
    reason: text("reason").notNull(),
    diffSummary: text("diff_summary").notNull(),
    proposedPromptPatchJson: json("proposed_prompt_patch_json")
      .$type<ProposedPromptPatchJson>()
      .notNull(),
    beforeScore: double("before_score").notNull(),
    afterScore: double("after_score").notNull(),
    status: mysqlEnum("status", ["pending", "approved", "rejected", "rolled_back"])
      .notNull()
      .default("pending"),
    approvalId: varchar("approval_id", { length: 36 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("tp_workspace_idx").on(t.workspaceId),
    index("tp_workspace_agent_idx").on(t.workspaceId, t.agentId),
  ]
);

/**
 * PHASE 4: KNOWLEDGE BASE & FEEDBACK MEMORY RAG (Tenant-Scoped)
 */
export const knowledgeDocs = mysqlTable(
  "knowledge_docs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 200 }).notNull(),
    category: mysqlEnum("category", [
      "sop",
      "coding_standard",
      "project_memory",
      "feedback_memory",
    ])
      .notNull()
      .default("sop"),
    content: text("content").notNull(),
    embeddingJson: json("embedding_json").$type<number[]>().notNull(),
    tagsJson: json("tags_json").$type<string[]>().notNull(),
    editableByOwner: boolean("editable_by_owner").notNull().default(true),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("kd_workspace_idx").on(t.workspaceId)]
);

/**
 * ENTERPRISE CONNECTORS & UNIVERSAL MCP ECOSYSTEM (Tenant-Scoped)
 */
export type ConnectorSlug =
  | "github"
  | "discord"
  | "linear"
  | "jira"
  | "figma"
  | "slack"
  | "sentry"
  | "vercel"
  | "mysql_readonly"
  | "postgres_readonly"
  | "custom_mcp";

export type ConnectorCategory = "core" | "devops_qa" | "database" | "custom_mcp";
export type ConnectorAuthType = "oauth2" | "api_token" | "connection_string" | "mcp_remote";
export type ScopeDecision = "allow" | "hold" | "deny";

export interface DiscoveredToolJson {
  name: string;
  description: string;
  riskLevel: "low" | "medium" | "high";
}

export const mcpConnectors = mysqlTable(
  "mcp_connectors",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    slug: mysqlEnum("slug", [
      "github",
      "discord",
      "linear",
      "jira",
      "figma",
      "slack",
      "sentry",
      "vercel",
      "mysql_readonly",
      "postgres_readonly",
      "custom_mcp",
    ]).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    category: mysqlEnum("category", ["core", "devops_qa", "database", "custom_mcp"])
      .notNull()
      .default("core"),
    authType: mysqlEnum("auth_type", [
      "oauth2",
      "api_token",
      "connection_string",
      "mcp_remote",
    ])
      .notNull()
      .default("api_token"),
    status: mysqlEnum("status", ["connected", "disconnected", "error"])
      .notNull()
      .default("disconnected"),
    encryptedConfig: text("encrypted_config"),
    maskedPreview: varchar("masked_preview", { length: 255 }),
    scopeMatrixJson: json("scope_matrix_json")
      .$type<Record<string, ScopeDecision>>()
      .notNull(),
    discoveredToolsJson: json("discovered_tools_json")
      .$type<DiscoveredToolJson[]>()
      .notNull(),
    lastSyncAt: timestamp("last_sync_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("mc_workspace_idx").on(t.workspaceId)]
);

export const agentConnectorPermissions = mysqlTable(
  "agent_connector_permissions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 })
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    connectorId: varchar("connector_id", { length: 36 })
      .notNull()
      .references(() => mcpConnectors.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    allowedScopesJson: json("allowed_scopes_json").$type<string[]>().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [
    index("acp_workspace_idx").on(t.workspaceId),
    uniqueIndex("acp_agent_connector_uniq").on(t.agentId, t.connectorId),
  ]
);

/**
 * PHASE 4: WORKSPACE INVOICES & BILLING (Tenant-Scoped)
 */
export const workspaceInvoices = mysqlTable(
  "workspace_invoices",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    periodLabel: varchar("period_label", { length: 64 }).notNull(),
    amountUsd: double("amount_usd").notNull().default(0),
    storageGb: double("storage_gb").notNull().default(0),
    apiTokensTotal: int("api_tokens_total").notNull().default(0),
    status: mysqlEnum("status", ["paid", "upcoming"]).notNull().default("upcoming"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("wi_workspace_idx").on(t.workspaceId)]
);

/**
 * SUPER ADMIN CONTROL PLANE TABLES (Platform-Wide Metadata Only — Zero Tenant Private Content)
 */
export const platformPlans = mysqlTable("platform_plans", {
  id: mysqlEnum("id", ["Free", "Pro", "Team"]).primaryKey(),
  monthlyPriceUsd: double("monthly_price_usd").notNull(),
  storageQuotaGb: double("storage_quota_gb").notNull(),
  maxAgents: int("max_agents").notNull(),
  maxDepartments: int("max_departments").notNull(),
  monthlySandboxCap: int("monthly_sandbox_cap").notNull(),
  builtInVoiceEnabled: boolean("built_in_voice_enabled").notNull().default(false),
  builtInVoiceCharLimit: int("built_in_voice_char_limit").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export interface PaymentMethodAccountConfig {
  id: "bank_transfer" | "jazzcash" | "easypaisa" | "wise" | "usdt";
  label: string;
  enabled: boolean;
  accountTitle: string;
  accountNumber: string;
  bankOrNetwork: string;
  instructions: string;
}

export const emailVerifications = mysqlTable(
  "email_verifications",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 191 }).notNull(),
    codeHash: varchar("code_hash", { length: 128 }).notNull(),
    purpose: mysqlEnum("purpose", ["verify_email", "reset_password"]).notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    used: boolean("used").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("ev_email_purpose_idx").on(t.email, t.purpose),
    index("ev_user_idx").on(t.userId),
  ]
);

export const paymentRequests = mysqlTable(
  "payment_requests",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    requestedPlan: mysqlEnum("requested_plan", ["Pro", "Team"]).notNull(),
    billingCycle: mysqlEnum("billing_cycle", ["monthly", "yearly"]).notNull().default("monthly"),
    amountUsd: double("amount_usd").notNull(),
    paymentMethod: mysqlEnum("payment_method", [
      "bank_transfer",
      "jazzcash",
      "easypaisa",
      "wise",
      "usdt",
    ]).notNull(),
    senderAccount: varchar("sender_account", { length: 160 }).notNull(),
    transactionReference: varchar("transaction_reference", { length: 160 }).notNull(),
    proofNote: text("proof_note"),
    status: mysqlEnum("status", ["pending", "approved", "rejected"]).notNull().default("pending"),
    rejectionReason: text("rejection_reason"),
    reviewedBy: varchar("reviewed_by", { length: 191 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    reviewedAt: timestamp("reviewed_at"),
  },
  (t) => [
    index("pr_workspace_idx").on(t.workspaceId),
    index("pr_status_idx").on(t.status),
  ]
);

export const platformSettings = mysqlTable("platform_settings", {
  id: varchar("id", { length: 32 }).primaryKey(),
  globalKillSwitch: boolean("global_kill_switch").notNull().default(false),
  cliOauthEnabled: boolean("cli_oauth_enabled").notNull().default(true),
  signupsEnabled: boolean("signups_enabled").notNull().default(true),
  maintenanceMode: boolean("maintenance_mode").notNull().default(false),
  announcementBanner: text("announcement_banner"),
  paymentMethodsConfig: json("payment_methods_config").$type<PaymentMethodAccountConfig[] | null>(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export const platformAuditLogs = mysqlTable(
  "platform_audit_logs",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    actorUserId: varchar("actor_user_id", { length: 36 }).notNull(),
    actorEmail: varchar("actor_email", { length: 191 }).notNull(),
    action: varchar("action", { length: 160 }).notNull(),
    targetType: varchar("target_type", { length: 64 }).notNull(),
    targetId: varchar("target_id", { length: 120 }).notNull(),
    metadata: json("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("pal_created_idx").on(t.createdAt)]
);

/**
 * AGENT SKILLS SYSTEM (`SKILL.md` Standard — Tenant-Scoped)
 */
export const workspaceSkills = mysqlTable(
  "workspace_skills",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 120 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description").notNull(),
    category: mysqlEnum("category", [
      "engineering",
      "qa",
      "security",
      "devops",
      "design",
      "custom",
    ])
      .notNull()
      .default("engineering"),
    sourceType: mysqlEnum("source_type", [
      "marketplace",
      "github_url",
      "cli_command",
      "custom",
    ])
      .notNull()
      .default("custom"),
    sourceRef: varchar("source_ref", { length: 512 }),
    skillMarkdown: longtext("skill_markdown").notNull(),
    requiredToolsJson: json("required_tools_json").$type<string[]>().notNull(),
    securityStatus: mysqlEnum("security_status", [
      "verified",
      "review_required",
      "blocked",
    ])
      .notNull()
      .default("verified"),
    version: varchar("version", { length: 32 }).notNull().default("1.0.0"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("ws_skills_workspace_idx").on(t.workspaceId),
    uniqueIndex("ws_skills_workspace_slug_uniq").on(t.workspaceId, t.slug),
  ]
);

export const agentSkills = mysqlTable(
  "agent_skills",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    agentId: varchar("agent_id", { length: 36 })
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    skillId: varchar("skill_id", { length: 36 })
      .notNull()
      .references(() => workspaceSkills.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    assignedAt: timestamp("assigned_at").defaultNow().notNull(),
  },
  (t) => [
    index("as_workspace_idx").on(t.workspaceId),
    index("as_workspace_agent_idx").on(t.workspaceId, t.agentId),
    uniqueIndex("as_agent_skill_uniq").on(t.agentId, t.skillId),
  ]
);

/**
 * JARVIS: per-user persistent conversation, attachments, CEO directives, agent meetings
 * and agent-to-agent messages (Tenant-Scoped).
 */
export interface JarvisAttachmentRefJson {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "pdf" | "text" | "document";
  sizeBytes: number;
}

export interface JarvisActionJson {
  tool: string;
  label: string;
  status: "success" | "blocked" | "info";
  detail: string;
}

export const jarvisMessages = mysqlTable(
  "jarvis_messages",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    role: mysqlEnum("role", ["user", "assistant"]).notNull(),
    content: longtext("content").notNull(),
    attachmentsJson: json("attachments_json").$type<JarvisAttachmentRefJson[]>().notNull(),
    actionsJson: json("actions_json").$type<JarvisActionJson[]>().notNull(),
    telemetryJson: json("telemetry_json").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  },
  (t) => [
    foreignKey({ name: "jm_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    index("jm_workspace_user_idx").on(t.workspaceId, t.userId, t.createdAt)]
);

export const jarvisMemories = mysqlTable(
  "jarvis_memories",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    content: varchar("content", { length: 500 }).notNull(),
    source: mysqlEnum("source", ["jarvis", "user"]).notNull().default("jarvis"),
    createdAt: timestamp("created_at", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  },
  (t) => [
    foreignKey({ name: "jmem_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    index("jmem_workspace_user_idx").on(t.workspaceId, t.userId, t.createdAt)]
);

export const jarvisAttachments = mysqlTable(
  "jarvis_attachments",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 120 }).notNull(),
    kind: mysqlEnum("kind", ["image", "pdf", "text", "document"]).notNull(),
    sizeBytes: int("size_bytes").notNull(),
    storagePath: varchar("storage_path", { length: 512 }).notNull(),
    extractedText: longtext("extracted_text"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    foreignKey({ name: "ja_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    index("ja_workspace_user_idx").on(t.workspaceId, t.userId)]
);

export const ceoDirectives = mysqlTable(
  "ceo_directives",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    scope: mysqlEnum("scope", ["company", "department", "agent"]).notNull(),
    targetId: varchar("target_id", { length: 36 }),
    text: text("text").notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: varchar("created_by", { length: 160 }).notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    foreignKey({ name: "cd_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    index("cd_workspace_idx").on(t.workspaceId, t.active)]
);

export interface MeetingTurnJson {
  speakerKind: "jarvis" | "agent";
  speakerId: string | null;
  speakerName: string;
  round: number;
  content: string;
  error?: boolean;
}

export interface MeetingActionItemJson {
  title: string;
  ownerAgentId: string | null;
  ownerName: string | null;
  taskId?: string | null;
}

export const agentMeetings = mysqlTable(
  "agent_meetings",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    agenda: text("agenda").notNull(),
    participantIds: json("participant_ids").$type<string[]>().notNull(),
    status: mysqlEnum("status", ["scheduled", "running", "completed", "failed", "cancelled"])
      .notNull()
      .default("scheduled"),
    scheduledFor: timestamp("scheduled_for"),
    transcriptJson: json("transcript_json").$type<MeetingTurnJson[]>().notNull(),
    minutes: longtext("minutes"),
    actionItemsJson: json("action_items_json").$type<MeetingActionItemJson[]>().notNull(),
    createdBy: varchar("created_by", { length: 160 }).notNull(),
    createdByUserId: varchar("created_by_user_id", { length: 36 }),
    error: text("error"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    completedAt: timestamp("completed_at"),
  },
  (t) => [
    foreignKey({ name: "am_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    index("am_workspace_idx").on(t.workspaceId, t.status)]
);

export const agentMessages = mysqlTable(
  "agent_messages",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    threadId: varchar("thread_id", { length: 36 }).notNull(),
    fromKind: mysqlEnum("from_kind", ["user", "jarvis", "agent"]).notNull(),
    fromId: varchar("from_id", { length: 36 }),
    fromName: varchar("from_name", { length: 160 }).notNull(),
    toAgentId: varchar("to_agent_id", { length: 36 }),
    toName: varchar("to_name", { length: 160 }),
    content: longtext("content").notNull(),
    meetingId: varchar("meeting_id", { length: 36 }),
    createdAt: timestamp("created_at", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  },
  (t) => [
    foreignKey({ name: "amsg_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    
    index("amsg_workspace_idx").on(t.workspaceId, t.createdAt),
    index("amsg_thread_idx").on(t.workspaceId, t.threadId),
  ]
);

/** Executive Protocols: each user's own one-click Jarvis commands (editable, reorderable). */
export const jarvisProtocols = mysqlTable(
  "jarvis_protocols",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    workspaceId: varchar("workspace_id", { length: 36 })
      .notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    label: varchar("label", { length: 60 }).notNull(),
    command: varchar("command", { length: 1000 }).notNull(),
    icon: varchar("icon", { length: 24 }).notNull().default("zap"),
    pinned: boolean("pinned").notNull().default(false),
    sortOrder: int("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  },
  (t) => [
    foreignKey({ name: "jproto_ws_fk", columns: [t.workspaceId], foreignColumns: [workspaces.id] }).onDelete("cascade"),
    index("jproto_workspace_user_idx").on(t.workspaceId, t.userId, t.sortOrder)]
);
