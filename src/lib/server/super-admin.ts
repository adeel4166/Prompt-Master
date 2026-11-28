import { execFile } from "child_process";
import crypto from "crypto";
import { promisify } from "util";
import { desc, eq, gte, sql } from "drizzle-orm";
import { getMysqlDb } from "./db";
import { createRedisConnection } from "./queue";
import {
  agents,
  discordConnections,
  githubInstallations,
  paymentRequests,
  platformAuditLogs,
  platformPlans,
  platformSettings,
  sandboxRuns,
  sessions,
  usageLogs,
  users,
  workspaceInvoices,
  workspaceMembers,
  workspaces,
} from "./schema";
import type { VerifiedSession } from "./auth";

const execFileAsync = promisify(execFile);

/**
 * STRICT ZERO-CONTENT PRIVACY RULE:
 * Every query in this module returns ONLY aggregated telemetry, metadata, quotas,
 * billing, and infrastructure status. It NEVER reads or exposes tenant source code,
 * prompts, agent memory, chat logs, or encrypted API keys/tokens.
 */

export async function logPlatformAudit(
  actor: VerifiedSession,
  action: string,
  targetType: string,
  targetId: string,
  metadata?: Record<string, unknown>
) {
  const db = getMysqlDb();
  if (!db) return;
  await db.insert(platformAuditLogs).values({
    id: `pal-${crypto.randomBytes(5).toString("hex")}`,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action,
    targetType,
    targetId,
    metadata: metadata ?? null,
  });
}

export async function getPlatformSettingsRow() {
  const db = getMysqlDb();
  const defaults = {
    id: "global",
    globalKillSwitch: false,
    cliOauthEnabled: true,
    signupsEnabled: true,
    maintenanceMode: false,
    announcementBanner: null as string | null,
    updatedAt: new Date(),
  };
  if (!db) return defaults;
  const rows = await db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1);
  return rows[0] ?? defaults;
}

/** Plan tiers exactly as configured in `platform_plans` (empty if the table has not been seeded). */
export async function getPlatformPlansRows() {
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  return db.select().from(platformPlans);
}

async function probeMysql(): Promise<"healthy" | "error"> {
  const db = getMysqlDb();
  if (!db) return "error";
  try {
    await db.execute(sql`SELECT 1`);
    return "healthy";
  } catch {
    return "error";
  }
}

async function probeRedis(): Promise<"healthy" | "unreachable"> {
  const conn = createRedisConnection();
  try {
    const pong = await Promise.race([
      conn.ping(),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
    return pong === "PONG" ? "healthy" : "unreachable";
  } catch {
    return "unreachable";
  } finally {
    conn.disconnect();
  }
}

async function probeDocker(): Promise<"docker" | "unavailable"> {
  try {
    await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 4000 });
    return "docker";
  } catch {
    return "unavailable";
  }
}

/** A bot is considered online if the pool wrote a heartbeat recently (the pool polls every 15s). */
const BOT_HEARTBEAT_FRESH_MS = 2 * 60_000;

export async function getAdminOverviewData() {
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  const settings = await getPlatformSettingsRow();

  const [wsRows, userRows, sbxRows, discRows, logRows] = await Promise.all([
    db
      .select({
        id: workspaces.id,
        plan: workspaces.plan,
        status: workspaces.status,
        planExpiresAt: workspaces.planExpiresAt,
        storageUsedGb: workspaces.storageUsedGb,
        storageQuotaGb: workspaces.storageQuotaGb,
        createdAt: workspaces.createdAt,
      })
      .from(workspaces),
    db.select({ id: users.id, status: users.status }).from(users),
    db.select({ id: sandboxRuns.id, status: sandboxRuns.status, mode: sandboxRuns.mode }).from(sandboxRuns),
    db
      .select({
        id: discordConnections.id,
        connected: discordConnections.connected,
        lastHeartbeatAt: discordConnections.lastHeartbeatAt,
      })
      .from(discordConnections),
    db
      .select({
        inputTokens: usageLogs.inputTokens,
        outputTokens: usageLogs.outputTokens,
        createdAt: usageLogs.createdAt,
      })
      .from(usageLogs)
      .where(gte(usageLogs.createdAt, new Date(Date.now() - 30 * 86_400_000))),
  ]);
  const approvedPayments = await db
    .select({
      workspaceId: paymentRequests.workspaceId,
      amountUsd: paymentRequests.amountUsd,
      billingCycle: paymentRequests.billingCycle,
      requestedPlan: paymentRequests.requestedPlan,
      reviewedAt: paymentRequests.reviewedAt,
    })
    .from(paymentRequests)
    .where(eq(paymentRequests.status, "approved"))
    .orderBy(desc(paymentRequests.reviewedAt));
  const latestPaymentByWs = new Map<string, (typeof approvedPayments)[number]>();
  for (const p of approvedPayments) {
    if (!latestPaymentByWs.has(p.workspaceId)) latestPaymentByWs.set(p.workspaceId, p);
  }

  const planBreakdown = { Free: 0, Pro: 0, Team: 0 };
  let mrrUsd = 0;
  let storageUsedGb = 0;
  let storageAllocatedGb = 0;

  const nowMs = Date.now();
  for (const w of wsRows) {
    planBreakdown[w.plan] += 1;
    // MRR = actually-paid subscriptions still inside their paid period, normalized to monthly.
    const paid = latestPaymentByWs.get(w.id);
    if (
      paid &&
      w.status === "active" &&
      paid.requestedPlan === w.plan &&
      w.planExpiresAt &&
      w.planExpiresAt.getTime() > nowMs
    ) {
      mrrUsd += paid.billingCycle === "yearly" ? paid.amountUsd / 12 : paid.amountUsd;
    }
    storageUsedGb += w.storageUsedGb;
    storageAllocatedGb += w.storageQuotaGb;
  }

  const now = Date.now();
  const dayAgo = now - 86_400_000;
  const monthAgo = now - 30 * 86_400_000;
  let tokens24h = 0;
  let tokens30d = 0;
  for (const l of logRows) {
    const t = l.createdAt.getTime();
    const total = l.inputTokens + l.outputTokens;
    if (t >= monthAgo) tokens30d += total;
    if (t >= dayAgo) tokens24h += total;
  }

  const activeStatuses = new Set(["provisioning", "cloning", "running", "verifying", "cleaning_up"]);
  const activeSandboxes = sbxRows.filter((r) => activeStatuses.has(r.status)).length;
  const connectedDiscordBots = discRows.filter(
    (d) => d.connected && d.lastHeartbeatAt && nowMs - d.lastHeartbeatAt.getTime() < BOT_HEARTBEAT_FRESH_MS
  ).length;
  const configuredDiscordBots = discRows.filter((d) => d.connected).length;
  const [mysqlHealth, redisHealth, dockerHealth] = await Promise.all([probeMysql(), probeRedis(), probeDocker()]);

  return {
    kpis: {
      totalWorkspaces: wsRows.length,
      totalUsers: userRows.length,
      mrrUsd: Number(mrrUsd.toFixed(2)),
      storageUsedGb: Number(storageUsedGb.toFixed(2)),
      storageAllocatedGb: Number(storageAllocatedGb.toFixed(2)),
      activeSandboxes,
      connectedDiscordBots,
      configuredDiscordBots,
      tokens24h,
      tokens30d,
    },
    planBreakdown,
    systemHealth: {
      mysql: mysqlHealth,
      redis: redisHealth,
      discordPool:
        configuredDiscordBots === 0
          ? "no_bots_configured"
          : connectedDiscordBots === configuredDiscordBots
          ? "active"
          : connectedDiscordBots > 0
          ? "degraded"
          : "offline",
      docker: dockerHealth,
    },
    settings,
  };
}

export async function listAdminWorkspaces() {
  const db = getMysqlDb();
  if (!db) return [];

  const [wsRows, memberRows, userRows, agentRows, sbxRows, ghRows, discRows] = await Promise.all([
    db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        plan: workspaces.plan,
        status: workspaces.status,
        companyPaused: workspaces.companyPaused,
        storageUsedGb: workspaces.storageUsedGb,
        storageQuotaGb: workspaces.storageQuotaGb,
        maxAgents: workspaces.maxAgents,
        monthlySandboxCap: workspaces.monthlySandboxCap,
        builtInVoiceOverride: workspaces.builtInVoiceOverride,
        builtInVoiceCharsUsed: workspaces.builtInVoiceCharsUsed,
        createdAt: workspaces.createdAt,
      })
      .from(workspaces)
      .orderBy(desc(workspaces.createdAt)),
    db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        userId: workspaceMembers.userId,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers),
    db.select({ id: users.id, email: users.email, name: users.name }).from(users),
    db.select({ workspaceId: agents.workspaceId }).from(agents),
    db.select({ workspaceId: sandboxRuns.workspaceId, status: sandboxRuns.status }).from(sandboxRuns),
    db.select({ workspaceId: githubInstallations.workspaceId, status: githubInstallations.status }).from(githubInstallations),
    db.select({ workspaceId: discordConnections.workspaceId, connected: discordConnections.connected }).from(discordConnections),
  ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const activeStatuses = new Set(["provisioning", "cloning", "running", "verifying", "cleaning_up"]);

  return wsRows.map((w) => {
    const ownerMem = memberRows.find((m) => m.workspaceId === w.id && m.role === "Owner") ?? memberRows.find((m) => m.workspaceId === w.id);
    const owner = ownerMem ? userMap.get(ownerMem.userId) : undefined;
    return {
      id: w.id,
      name: w.name,
      ownerEmail: owner?.email ?? "unknown",
      plan: w.plan,
      status: w.companyPaused ? "paused" : w.status,
      storageUsedGb: w.storageUsedGb,
      storageQuotaGb: w.storageQuotaGb,
      agentsCount: agentRows.filter((a) => a.workspaceId === w.id).length,
      maxAgents: w.maxAgents,
      monthlySandboxCap: w.monthlySandboxCap,
      builtInVoiceOverride: w.builtInVoiceOverride,
      builtInVoiceCharsUsed: w.builtInVoiceCharsUsed,
      activeSandboxes: sbxRows.filter((r) => r.workspaceId === w.id && activeStatuses.has(r.status)).length,
      githubConnected: ghRows.some((g) => g.workspaceId === w.id && g.status === "active"),
      discordConnected: discRows.some((d) => d.workspaceId === w.id && d.connected),
      createdAt: w.createdAt.toISOString(),
    };
  });
}

export async function listAdminUsers() {
  const db = getMysqlDb();
  if (!db) return [];

  const [userRows, memberRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        totpEnabled: users.totpEnabled,
        isSuperAdmin: users.isSuperAdmin,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt)),
    db.select({ userId: workspaceMembers.userId, workspaceId: workspaceMembers.workspaceId }).from(workspaceMembers),
  ]);

  return userRows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    workspacesCount: memberRows.filter((m) => m.userId === u.id).length,
    totpEnabled: u.totpEnabled,
    isSuperAdmin: u.isSuperAdmin,
    status: u.status,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  }));
}

export async function listAdminInfrastructure() {
  const db = getMysqlDb();
  if (!db) return { topStorageWorkspaces: [], sandboxRuns: [], discordBots: [] };

  const [wsRows, sbxRows, discRows] = await Promise.all([
    db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        plan: workspaces.plan,
        storageUsedGb: workspaces.storageUsedGb,
        storageQuotaGb: workspaces.storageQuotaGb,
      })
      .from(workspaces)
      .orderBy(desc(workspaces.storageUsedGb))
      .limit(10),
    db
      .select({
        id: sandboxRuns.id,
        workspaceId: sandboxRuns.workspaceId,
        taskId: sandboxRuns.taskId,
        containerId: sandboxRuns.containerId,
        mode: sandboxRuns.mode,
        status: sandboxRuns.status,
        diskUsedMb: sandboxRuns.diskUsedMb,
        startedAt: sandboxRuns.startedAt,
        destroyedAt: sandboxRuns.destroyedAt,
      })
      .from(sandboxRuns)
      .orderBy(desc(sandboxRuns.startedAt))
      .limit(30),
    db
      .select({
        id: discordConnections.id,
        workspaceId: discordConnections.workspaceId,
        guildId: discordConnections.guildId,
        guildName: discordConnections.guildName,
        connected: discordConnections.connected,
        lastHeartbeatAt: discordConnections.lastHeartbeatAt,
      })
      .from(discordConnections),
  ]);

  return {
    topStorageWorkspaces: wsRows,
    sandboxRuns: sbxRows.map((r) => ({
      ...r,
      startedAt: r.startedAt.toISOString(),
      destroyedAt: r.destroyedAt?.toISOString() ?? null,
    })),
    discordBots: discRows.map((d) => ({
      ...d,
      lastHeartbeatAt: d.lastHeartbeatAt?.toISOString() ?? null,
    })),
  };
}

export async function listAdminBilling() {
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  const plans = await getPlatformPlansRows();

  const [invRows, wsRows] = await Promise.all([
    db.select().from(workspaceInvoices).orderBy(desc(workspaceInvoices.createdAt)).limit(50),
    db.select({ id: workspaces.id, name: workspaces.name, plan: workspaces.plan }).from(workspaces),
  ]);
  const wsMap = new Map(wsRows.map((w) => [w.id, w]));

  return {
    plans,
    invoices: invRows.map((inv) => ({
      id: inv.id,
      workspaceId: inv.workspaceId,
      workspaceName: wsMap.get(inv.workspaceId)?.name ?? inv.workspaceId,
      plan: inv.periodLabel.match(/^(Free|Pro|Team)\b/)?.[1] ?? null,
      periodLabel: inv.periodLabel,
      amountUsd: inv.amountUsd,
      storageGb: inv.storageGb,
      apiTokensTotal: inv.apiTokensTotal,
      status: inv.status,
      createdAt: inv.createdAt.toISOString(),
    })),
  };
}

export async function forceLogoutUser(userId: string) {
  const db = getMysqlDb();
  if (!db) return;
  await db.delete(sessions).where(eq(sessions.userId, userId));
}
