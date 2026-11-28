import crypto from "crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { paymentRequests, platformPlans } from "@/lib/server/schema";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const upgradeSchema = z.object({
  requestedPlan: z.enum(["Pro", "Team"]),
  billingCycle: z.enum(["monthly", "yearly"]),
  paymentMethod: z.enum(["bank_transfer", "jazzcash", "easypaisa", "wise", "usdt"]),
  senderAccount: z.string().min(3).max(160),
  transactionReference: z.string().min(3).max(160),
  proofNote: z.string().max(1000).optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = upgradeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Please fill all required payment proof fields." }, { status: 400 });
    }

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL database required." }, { status: 503 });

    const planRows = await db
      .select()
      .from(platformPlans)
      .where(eq(platformPlans.id, parsed.data.requestedPlan))
      .limit(1);
    if (!planRows[0]) {
      return NextResponse.json(
        { error: `The ${parsed.data.requestedPlan} plan is not configured on this platform. Contact support.` },
        { status: 409 }
      );
    }
    const monthlyPrice = planRows[0].monthlyPriceUsd;
    if (!(monthlyPrice > 0)) {
      return NextResponse.json({ error: `The ${parsed.data.requestedPlan} plan has no price configured.` }, { status: 409 });
    }

    // Reject duplicate submissions of the same transaction reference, and only one pending request at a time.
    const existingRows = await db
      .select({ id: paymentRequests.id, status: paymentRequests.status, transactionReference: paymentRequests.transactionReference })
      .from(paymentRequests)
      .where(eq(paymentRequests.workspaceId, session.workspaceId));
    const txRef = parsed.data.transactionReference.trim();
    if (existingRows.some((r) => r.transactionReference.toLowerCase() === txRef.toLowerCase() && r.status !== "rejected")) {
      return NextResponse.json({ error: "This transaction reference has already been submitted." }, { status: 409 });
    }
    if (existingRows.some((r) => r.status === "pending")) {
      return NextResponse.json(
        { error: "You already have a pending upgrade request. Wait for it to be reviewed before submitting another." },
        { status: 409 }
      );
    }
    const amountUsd =
      parsed.data.billingCycle === "yearly"
        ? Number((monthlyPrice * 12 * 0.8).toFixed(2)) // 20% yearly discount
        : monthlyPrice;

    const id = `pay-${crypto.randomBytes(5).toString("hex")}`;
    await db.insert(paymentRequests).values({
      id,
      workspaceId: session.workspaceId,
      requestedPlan: parsed.data.requestedPlan,
      billingCycle: parsed.data.billingCycle,
      amountUsd,
      paymentMethod: parsed.data.paymentMethod,
      senderAccount: parsed.data.senderAccount.trim(),
      transactionReference: parsed.data.transactionReference.trim(),
      proofNote: parsed.data.proofNote?.trim() || null,
      status: "pending",
    });

    await withWorkspaceScope(session.workspaceId).auditLogs.insert({
      actor: session.name,
      action: "BILLING_UPGRADE_REQUEST_SUBMITTED",
      target: `${parsed.data.requestedPlan} (${parsed.data.billingCycle})`,
      metadata: {
        paymentRequestId: id,
        amountUsd,
        paymentMethod: parsed.data.paymentMethod,
        transactionReference: parsed.data.transactionReference.trim(),
      },
    });

    return NextResponse.json({ ok: true, id, amountUsd, status: "pending" }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
