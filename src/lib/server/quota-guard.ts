import { eq } from "drizzle-orm";
import { getMysqlDb } from "./db";
import { platformPlans } from "./schema";
import { withWorkspaceScope } from "./tenant-db";

export interface WorkspaceQuotaSnapshot {
  plan: "Free" | "Pro" | "Team";
  subscriptionStatus: "active" | "trialing" | "past_due" | "expired";
  billingCycle: "monthly" | "yearly";
  planExpiresAt: string | null;
  agentsUsed: number;
  maxAgents: number;
  departmentsUsed: number;
  maxDepartments: number;
  storageUsedGb: number;
  storageQuotaGb: number;
  voiceCharsUsed: number;
  voiceCharLimit: number;
  builtInVoiceEnabled: boolean;
  monthlyPriceUsd: number;
}

export async function getWorkspaceQuotaSnapshot(workspaceId: string): Promise<WorkspaceQuotaSnapshot> {
  const tenant = withWorkspaceScope(workspaceId);
  const [ws, ags, depts] = await Promise.all([
    tenant.workspace.get(),
    tenant.agents.list(),
    tenant.departments.list(),
  ]);

  if (!ws) throw new Error("Workspace not found.");
  const plan = ws.plan;
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  const rows = await db.select().from(platformPlans).where(eq(platformPlans.id, plan)).limit(1);
  const planRow = rows[0];
  if (!planRow) {
    // Fail closed: never enforce (or display) invented limits when the plan catalog is missing.
    throw new Error(`Plan "${plan}" is not configured in platform_plans. A platform admin must configure plan limits.`);
  }

  const wsAny = ws as unknown as {
    subscriptionStatus?: "active" | "trialing" | "past_due" | "expired";
    billingCycle?: "monthly" | "yearly";
    planExpiresAt?: Date | null;
    builtInVoiceOverride?: "inherit" | "enabled" | "disabled";
    builtInVoiceCharsUsed?: number;
    maxAgents?: number;
  };

  const voiceEnabled =
    wsAny?.builtInVoiceOverride === "enabled"
      ? true
      : wsAny?.builtInVoiceOverride === "disabled"
      ? false
      : planRow.builtInVoiceEnabled;

  return {
    plan,
    subscriptionStatus: wsAny?.subscriptionStatus ?? "active",
    billingCycle: wsAny?.billingCycle ?? "monthly",
    planExpiresAt: wsAny?.planExpiresAt ? new Date(wsAny.planExpiresAt).toISOString() : null,
    agentsUsed: ags.length,
    // Per-workspace limit (set from the plan on upgrade, adjustable by a platform admin).
    maxAgents: wsAny.maxAgents ?? planRow.maxAgents,
    departmentsUsed: depts.length,
    maxDepartments: planRow.maxDepartments,
    storageUsedGb: ws.storageUsedGb,
    storageQuotaGb: ws.storageQuotaGb,
    voiceCharsUsed: wsAny?.builtInVoiceCharsUsed ?? 0,
    voiceCharLimit: planRow.builtInVoiceCharLimit,
    builtInVoiceEnabled: voiceEnabled,
    monthlyPriceUsd: planRow.monthlyPriceUsd,
  };
}

export async function enforceAgentQuota(workspaceId: string): Promise<
  { allowed: true } | { allowed: false; status: 402; error: string; upgradeUrl: string }
> {
  const snap = await getWorkspaceQuotaSnapshot(workspaceId);
  if (snap.agentsUsed >= snap.maxAgents) {
    return {
      allowed: false,
      status: 402,
      error: `Agent limit reached (${snap.agentsUsed}/${snap.maxAgents} on ${snap.plan} Plan). Upgrade your plan in Billing to hire more agents.`,
      upgradeUrl: "/app/settings?tab=billing",
    };
  }
  return { allowed: true };
}

export async function enforceDepartmentQuota(workspaceId: string): Promise<
  { allowed: true } | { allowed: false; status: 402; error: string; upgradeUrl: string }
> {
  const snap = await getWorkspaceQuotaSnapshot(workspaceId);
  if (snap.departmentsUsed >= snap.maxDepartments) {
    return {
      allowed: false,
      status: 402,
      error: `Department limit reached (${snap.departmentsUsed}/${snap.maxDepartments} on ${snap.plan} Plan). Upgrade your plan in Billing to add more departments.`,
      upgradeUrl: "/app/settings?tab=billing",
    };
  }
  return { allowed: true };
}

export async function enforceStorageQuota(workspaceId: string): Promise<
  { allowed: true } | { allowed: false; status: 402; error: string; upgradeUrl: string }
> {
  const snap = await getWorkspaceQuotaSnapshot(workspaceId);
  if (snap.storageUsedGb >= snap.storageQuotaGb) {
    return {
      allowed: false,
      status: 402,
      error: `Storage quota exceeded (${snap.storageUsedGb.toFixed(2)}/${snap.storageQuotaGb} GB on ${snap.plan} Plan). Upgrade your plan to provision more sandboxes.`,
      upgradeUrl: "/app/settings?tab=billing",
    };
  }
  return { allowed: true };
}
