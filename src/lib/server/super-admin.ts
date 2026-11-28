import crypto from "crypto";
import { desc, eq } from "drizzle-orm";
import { getMysqlDb } from "./db";
import {
  agents,
  discordConnections,
  githubInstallations,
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

export async function getPlatformPlansRows() {
  const db = getMysqlDb();
  const defaults = [
    { id: "Free" as const, monthlyPriceUsd: 0, storageQuotaGb: 5, maxAgents: 5, maxDepartments: 3, monthlySandboxCap: 100, builtInVoiceEnabled: false, builtInVoiceCharLimit: 0 },
    { id: "Pro" as const, monthlyPriceUsd: 99, storageQuotaGb: 50, maxAgents: 20, maxDepartments: 10, monthlySandboxCap: 1000, builtInVoiceEnabled: true, builtInVoiceCharLimit: 50_000 },
    { id: "Team" as const, monthlyPriceUsd: 249, storageQuotaGb: 100, maxAgents: 60, maxDepartments: 25, monthlySandboxCap: 5000, builtInVoiceEnabled: true, builtInVoiceCharLimit: 250_000 },
  ];
  if (!db) return defaults;
  const rows = await db.select().from(platformPlans);
  return rows.length > 0 ? rows : defaults;
}

export async function getAdminOverviewData() {
  const db = getMysqlDb();
  const [plans, settings] = await Promise.all([getPlatformPlansRows(), getPlatformSettingsRow()]);
  const priceMap = new Map(plans.map((p) => [p.id, p.monthlyPriceUsd]));

  if (!db) {
    return {
      kpis: {
        totalWorkspaces: 1,
        totalUsers: 1,
        mrrUsd: 249,
        storageUsedGb: 38.4,
        storageAllocatedGb: 100,
        activeSandboxes: 0,
        connectedDiscordBots: 1,
        tokens24h: 0,
        tokens30d: 0,
      },
      planBreakdown: { Free: 0, Pro: 0, Team: 1 },
      systemHealth: { mysql: "fallback", redis: "standby", discordPool: "standby", docker: "local_fallback" },
      settings,
    };
  }

  const [wsRows, userRows, sbxRows, discRows, logRows] = await Promise.all([
    db
      .select({
        id: workspaces.id,
        plan: workspaces.plan,
        status: workspaces.status,
        storageUsedGb: workspaces.storageUsedGb,
        storageQuotaGb: workspaces.storageQuotaGb,
        createdAt: workspaces.createdAt,
      })
      .from(workspaces),
    db.select({ id: users.id, status: users.status }).from(users),
    db.select({ id: sandboxRuns.id, status: sandboxRuns.status, mode: sandboxRuns.mode }).from(sandboxRuns),
    db.select({ id: discordConnections.id, connected: discordConnections.connected }).from(discordConnections),
    db
      .select({
        inputTokens: usageLogs.inputTokens,
        outputTokens: usageLogs.outputTokens,
        createdAt: usageLogs.createdAt,
      })
      .from(usageLogs),
  ]);

  const planBreakdown = { Free: 0, Pro: 0, Team: 0 };
  let mrrUsd = 0;
  let storageUsedGb = 0;
  let storageAllocatedGb = 0;

  for (const w of wsRows) {
    planBreakdown[w.plan] += 1;
    if (w.status === "active") {
      mrrUsd += priceMap.get(w.plan) ?? 0;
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
  const connectedDiscordBots = discRows.filter((d) => d.connected).length;

  return {
    kpis: {
      totalWorkspaces: wsRows.length,
      totalUsers: userRows.length,
      mrrUsd: Number(mrrUsd.toFixed(2)),
      storageUsedGb: Number(storageUsedGb.toFixed(2)),
      storageAllocatedGb: Number(storageAllocatedGb.toFixed(2)),
      activeSandboxes,
      connectedDiscordBots,
      tokens24h,
      tokens30d,
    },
    planBreakdown,
    systemHealth: {
      mysql: "healthy",
      redis: process.env.REDIS_URL ? "configured" : "local_fallback",
      discordPool: connectedDiscordBots > 0 ? "active" : "standby",
      docker: sbxRows.some((r) => r.mode === "docker") ? "docker" : "local_fallback",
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
  const plans = await getPlatformPlansRows();
  if (!db) return { plans, invoices: [] };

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
      plan: wsMap.get(inv.workspaceId)?.plan ?? "Team",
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
