import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { getWorkspaceQuotaSnapshot } from "@/lib/server/quota-guard";
import { paymentRequests, platformPlans, platformSettings } from "@/lib/server/schema";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

export async function GET() {
  try {
    const session = await requireSession();
    const tenant = withWorkspaceScope(session.workspaceId);
    const db = getMysqlDb();

    const [quota, invoices, logs] = await Promise.all([
      getWorkspaceQuotaSnapshot(session.workspaceId),
      tenant.workspaceInvoices.list(),
      tenant.usageLogs.list(),
    ]);

    const apiSpendUsd = Number(
      logs
        .filter((l) => l.authMethod === "api_key")
        .reduce((s, l) => s + l.costUsd, 0)
        .toFixed(2)
    );

    let plans: {
      id: "Free" | "Pro" | "Team";
      monthlyPriceUsd: number;
      storageQuotaGb: number;
      maxAgents: number;
      maxDepartments: number;
      builtInVoiceEnabled: boolean;
      builtInVoiceCharLimit: number;
    }[] = [];
    let paymentMethods: unknown[] = [];
    let requests: {
      id: string;
      requestedPlan: string;
      billingCycle: string;
      amountUsd: number;
      paymentMethod: string;
      senderAccount: string;
      transactionReference: string;
      proofNote: string | null;
      status: string;
      rejectionReason: string | null;
      createdAt: string;
      reviewedAt: string | null;
    }[] = [];

    if (db) {
      const [planRows, settingsRows, reqRows] = await Promise.all([
        db.select().from(platformPlans),
        db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1),
        db
          .select()
          .from(paymentRequests)
          .where(eq(paymentRequests.workspaceId, session.workspaceId))
          .orderBy(desc(paymentRequests.createdAt)),
      ]);
      plans = planRows;
      paymentMethods = (settingsRows[0]?.paymentMethodsConfig ?? []).filter((m) => m.enabled);
      requests = reqRows.map((r) => ({
        id: r.id,
        requestedPlan: r.requestedPlan,
        billingCycle: r.billingCycle,
        amountUsd: r.amountUsd,
        paymentMethod: r.paymentMethod,
        senderAccount: r.senderAccount,
        transactionReference: r.transactionReference,
        proofNote: r.proofNote,
        status: r.status,
        rejectionReason: r.rejectionReason,
        createdAt: r.createdAt.toISOString(),
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
      }));
    }

    return NextResponse.json({
      plan: quota.plan,
      subscriptionStatus: quota.subscriptionStatus,
      billingCycle: quota.billingCycle,
      planExpiresAt: quota.planExpiresAt,
      usage: {
        agentsUsed: quota.agentsUsed,
        maxAgents: quota.maxAgents,
        departmentsUsed: quota.departmentsUsed,
        maxDepartments: quota.maxDepartments,
        storageUsedGb: quota.storageUsedGb,
        storageQuotaGb: quota.storageQuotaGb,
        voiceCharsUsed: quota.voiceCharsUsed,
        voiceCharLimit: quota.voiceCharLimit,
        builtInVoiceEnabled: quota.builtInVoiceEnabled,
        apiSpendUsd,
      },
      plans,
      paymentMethods,
      paymentRequests: requests,
      invoices: invoices.map((inv) => ({
        id: inv.id,
        date: inv.periodLabel,
        amountUsd: inv.amountUsd,
        storageGb: inv.storageGb,
        apiTokensTotal: inv.apiTokensTotal,
        status: inv.status === "paid" ? "Paid" : "Upcoming",
        // Plan billed on this invoice (recorded in the period label at approval time), not the current plan.
        plan: inv.periodLabel.match(/^(Free|Pro|Team)\b/)?.[1] ?? null,
        createdAt: inv.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
