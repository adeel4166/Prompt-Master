import crypto from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { sendSubscriptionApprovedEmail } from "@/lib/server/mailer";
import {
  paymentRequests,
  platformPlans,
  platformSettings,
  users,
  workspaceInvoices,
  workspaceMembers,
  workspaces,
} from "@/lib/server/schema";
import { listAdminBilling, logPlatformAudit } from "@/lib/server/super-admin";

const patchPlanSchema = z.object({
  id: z.enum(["Free", "Pro", "Team"]),
  monthlyPriceUsd: z.number().min(0).max(50_000),
  storageQuotaGb: z.number().min(1).max(10_000),
  maxAgents: z.number().int().min(1).max(1000),
  maxDepartments: z.number().int().min(1).max(200),
  monthlySandboxCap: z.number().int().min(10).max(100_000),
  builtInVoiceEnabled: z.boolean().optional(),
  builtInVoiceCharLimit: z.number().int().min(0).max(10_000_000).optional(),
});

const patchPaymentMethodsSchema = z.object({
  action: z.literal("update_payment_methods"),
  paymentMethodsConfig: z.array(
    z.object({
      id: z.enum(["bank_transfer", "jazzcash", "easypaisa", "wise", "usdt"]),
      label: z.string().min(1).max(80),
      enabled: z.boolean(),
      accountTitle: z.string().max(120),
      accountNumber: z.string().max(180),
      bankOrNetwork: z.string().max(120),
      instructions: z.string().max(400),
    })
  ),
});

const reviewPaymentSchema = z.object({
  action: z.enum(["approve_payment", "reject_payment"]),
  paymentRequestId: z.string().min(1),
  rejectionReason: z.string().max(500).optional(),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const base = await listAdminBilling();
    const db = getMysqlDb();
    let paymentMethodsConfig: unknown[] = [];
    let pendingAndRecentPayments: unknown[] = [];

    if (db) {
      const [settingsRows, reqRows, wsRows, memberRows, userRows] = await Promise.all([
        db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1),
        db.select().from(paymentRequests).orderBy(desc(paymentRequests.createdAt)).limit(50),
        db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces),
        db.select().from(workspaceMembers).where(eq(workspaceMembers.role, "Owner")),
        db.select({ id: users.id, email: users.email, name: users.name }).from(users),
      ]);

      paymentMethodsConfig = settingsRows[0]?.paymentMethodsConfig ?? [];
      const wsMap = new Map(wsRows.map((w) => [w.id, w.name]));
      const userMap = new Map(userRows.map((u) => [u.id, u]));
      const ownerByWs = new Map<string, { email: string; name: string }>();
      for (const m of memberRows) {
        const u = userMap.get(m.userId);
        if (u) ownerByWs.set(m.workspaceId, { email: u.email, name: u.name });
      }

      pendingAndRecentPayments = reqRows.map((r) => ({
        id: r.id,
        workspaceId: r.workspaceId,
        workspaceName: wsMap.get(r.workspaceId) ?? r.workspaceId,
        ownerEmail: ownerByWs.get(r.workspaceId)?.email ?? null,
        requestedPlan: r.requestedPlan,
        billingCycle: r.billingCycle,
        amountUsd: r.amountUsd,
        paymentMethod: r.paymentMethod,
        senderAccount: r.senderAccount,
        transactionReference: r.transactionReference,
        proofNote: r.proofNote,
        status: r.status,
        rejectionReason: r.rejectionReason,
        reviewedBy: r.reviewedBy,
        createdAt: r.createdAt.toISOString(),
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
      }));
    }

    return NextResponse.json({
      ...base,
      paymentMethodsConfig,
      paymentRequests: pendingAndRecentPayments,
    });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json();
    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    // 1. Update Receiving Payment Methods Config
    if (body?.action === "update_payment_methods") {
      const parsed = patchPaymentMethodsSchema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: "Invalid payment methods config" }, { status: 400 });
      await db
        .update(platformSettings)
        .set({ paymentMethodsConfig: parsed.data.paymentMethodsConfig })
        .where(eq(platformSettings.id, "global"));
      await logPlatformAudit(admin, "ADMIN_PAYMENT_METHODS_UPDATED", "platform_settings", "global", {
        enabledCount: parsed.data.paymentMethodsConfig.filter((m) => m.enabled).length,
      });
      return NextResponse.json({ ok: true });
    }

    // 2. Approve or Reject Manual Payment Request
    if (body?.action === "approve_payment" || body?.action === "reject_payment") {
      const parsed = reviewPaymentSchema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: "Invalid payment review payload" }, { status: 400 });

      const reqRows = await db
        .select()
        .from(paymentRequests)
        .where(eq(paymentRequests.id, parsed.data.paymentRequestId))
        .limit(1);
      const pr = reqRows[0];
      if (!pr) return NextResponse.json({ error: "Payment request not found" }, { status: 404 });
      if (pr.status !== "pending") {
        return NextResponse.json({ error: `Payment request is already ${pr.status}.` }, { status: 409 });
      }

      if (parsed.data.action === "reject_payment") {
        await db
          .update(paymentRequests)
          .set({
            status: "rejected",
            rejectionReason: parsed.data.rejectionReason?.trim() || "Payment reference could not be verified.",
            reviewedBy: admin.email,
            reviewedAt: new Date(),
          })
          .where(and(eq(paymentRequests.id, pr.id), eq(paymentRequests.status, "pending")));
        await logPlatformAudit(admin, "ADMIN_PAYMENT_REJECTED", "payment_request", pr.id, {
          workspaceId: pr.workspaceId,
          reason: parsed.data.rejectionReason,
        });
        return NextResponse.json({ ok: true, status: "rejected" });
      }

      // APPROVE PAYMENT: upgrade workspace plan, extend expiry, create paid invoice, email owner
      const planRows = await db.select().from(platformPlans).where(eq(platformPlans.id, pr.requestedPlan)).limit(1);
      const planCfg = planRows[0];
      if (!planCfg) {
        return NextResponse.json({ error: `Plan ${pr.requestedPlan} is not configured in platform_plans.` }, { status: 409 });
      }
      const [currentWs] = await db.select().from(workspaces).where(eq(workspaces.id, pr.workspaceId)).limit(1);
      if (!currentWs) return NextResponse.json({ error: "Workspace for this payment no longer exists." }, { status: 404 });
      const daysToAdd = pr.billingCycle === "yearly" ? 365 : 30;
      // Renewals of the same plan extend from the current expiry instead of discarding remaining paid time.
      const baseMs =
        currentWs.plan === pr.requestedPlan && currentWs.planExpiresAt && currentWs.planExpiresAt.getTime() > Date.now()
          ? currentWs.planExpiresAt.getTime()
          : Date.now();
      const expiresAt = new Date(baseMs + daysToAdd * 86_400_000);

      // Claim the request atomically (pending -> approved) so concurrent approvals cannot double-apply.
      const [claim] = await db
        .update(paymentRequests)
        .set({
          status: "approved",
          rejectionReason: null,
          reviewedBy: admin.email,
          reviewedAt: new Date(),
        })
        .where(and(eq(paymentRequests.id, pr.id), eq(paymentRequests.status, "pending")));
      if (!claim || claim.affectedRows !== 1) {
        return NextResponse.json({ error: "Payment request was already reviewed." }, { status: 409 });
      }

      await db
        .update(workspaces)
        .set({
          plan: pr.requestedPlan,
          subscriptionStatus: "active",
          billingCycle: pr.billingCycle,
          planExpiresAt: expiresAt,
          storageQuotaGb: planCfg.storageQuotaGb,
          maxAgents: planCfg.maxAgents,
          monthlySandboxCap: planCfg.monthlySandboxCap,
        })
        .where(eq(workspaces.id, pr.workspaceId));


      const invoiceId = `INV-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      const periodLabel = `${pr.requestedPlan} (${pr.billingCycle}) — ${new Date().toISOString().slice(0, 10)}`;
      await db.insert(workspaceInvoices).values({
        id: invoiceId,
        workspaceId: pr.workspaceId,
        periodLabel,
        amountUsd: pr.amountUsd,
        storageGb: planCfg.storageQuotaGb,
        apiTokensTotal: 0,
        status: "paid",
      });

      // Email confirmation to the workspace Owner (delivery result is recorded, never assumed)
      let emailResult: { delivered: boolean; error?: string } = { delivered: false, error: "No workspace Owner found." };
      const ownerMembers = await db
        .select()
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, pr.workspaceId), eq(workspaceMembers.role, "Owner")))
        .limit(1);
      if (ownerMembers[0]) {
        const ownerUser = await db.select().from(users).where(eq(users.id, ownerMembers[0].userId)).limit(1);
        if (ownerUser[0]) {
          emailResult = await sendSubscriptionApprovedEmail({
            to: ownerUser[0].email,
            name: ownerUser[0].name,
            workspaceName: currentWs.name,
            plan: pr.requestedPlan,
            billingCycle: pr.billingCycle,
            amountUsd: pr.amountUsd,
            expiresAt,
            invoiceId,
          }).catch((err: Error) => ({ delivered: false, error: err.message }));
        }
      }

      await logPlatformAudit(admin, "ADMIN_PAYMENT_APPROVED", "payment_request", pr.id, {
        workspaceId: pr.workspaceId,
        plan: pr.requestedPlan,
        billingCycle: pr.billingCycle,
        amountUsd: pr.amountUsd,
        invoiceId,
        expiresAt: expiresAt.toISOString(),
        emailDelivered: emailResult.delivered,
        emailError: emailResult.error ?? null,
      });

      return NextResponse.json({
        ok: true,
        status: "approved",
        invoiceId,
        expiresAt: expiresAt.toISOString(),
        emailDelivered: emailResult.delivered,
        emailError: emailResult.error ?? null,
      });
    }

    // 3. Default: Update Platform Plan Tier
    const parsed = patchPlanSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid plan config" }, { status: 400 });

    const { id, ...rest } = parsed.data;
    await db.update(platformPlans).set(rest).where(eq(platformPlans.id, id));
    await logPlatformAudit(admin, "ADMIN_PLAN_UPDATED", "platform_plan", id, rest);
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
