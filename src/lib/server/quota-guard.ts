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

const DEFAULT_PLANS = {
  Free: {
    monthlyPriceUsd: 0,
    storageQuotaGb: 5,
    maxAgents: 5,
    maxDepartments: 3,
    monthlySandboxCap: 100,
    builtInVoiceEnabled: false,
    builtInVoiceCharLimit: 0,
  },
  Pro: {
    monthlyPriceUsd: 99,
    storageQuotaGb: 50,
    maxAgents: 20,
    maxDepartments: 10,
    monthlySandboxCap: 1000,
    builtInVoiceEnabled: true,
    builtInVoiceCharLimit: 50_000,
  },
  Team: {
    monthlyPriceUsd: 249,
    storageQuotaGb: 100,
    maxAgents: 60,
    maxDepartments: 25,
    monthlySandboxCap: 5000,
    builtInVoiceEnabled: true,
    builtInVoiceCharLimit: 250_000,
  },
} as const;

export async function getWorkspaceQuotaSnapshot(workspaceId: string): Promise<WorkspaceQuotaSnapshot> {
  const tenant = withWorkspaceScope(workspaceId);
  const [ws, ags, depts] = await Promise.all([
    tenant.workspace.get(),
    tenant.agents.list(),
    tenant.departments.list(),
  ]);

  const plan = ws?.plan ?? "Free";
  const db = getMysqlDb();
  let planRow: {
    monthlyPriceUsd: number;
    storageQuotaGb: number;
    maxAgents: number;
    maxDepartments: number;
    monthlySandboxCap: number;
    builtInVoiceEnabled: boolean;
    builtInVoiceCharLimit: number;
  } = { ...DEFAULT_PLANS[plan] };
  if (db) {
    const rows = await db.select().from(platformPlans).where(eq(platformPlans.id, plan)).limit(1);
    if (rows[0]) {
      planRow = {
        monthlyPriceUsd: rows[0].monthlyPriceUsd,
        storageQuotaGb: rows[0].storageQuotaGb,
        maxAgents: rows[0].maxAgents,
        maxDepartments: rows[0].maxDepartments,
        monthlySandboxCap: rows[0].monthlySandboxCap,
        builtInVoiceEnabled: rows[0].builtInVoiceEnabled,
        builtInVoiceCharLimit: rows[0].builtInVoiceCharLimit,
      };
    }
  }

  const wsAny = ws as unknown as {
    subscriptionStatus?: "active" | "trialing" | "past_due" | "expired";
    billingCycle?: "monthly" | "yearly";
    planExpiresAt?: Date | null;
    builtInVoiceOverride?: "inherit" | "enabled" | "disabled";
    builtInVoiceCharsUsed?: number;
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
    maxAgents: planRow.maxAgents,
    departmentsUsed: depts.length,
    maxDepartments: planRow.maxDepartments,
    storageUsedGb: ws?.storageUsedGb ?? 0,
    storageQuotaGb: ws?.storageQuotaGb ?? planRow.storageQuotaGb,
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
