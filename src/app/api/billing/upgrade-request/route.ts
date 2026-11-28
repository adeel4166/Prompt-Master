import crypto from "crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { paymentRequests, platformPlans } from "@/lib/server/schema";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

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
    const monthlyPrice = planRows[0]?.monthlyPriceUsd ?? (parsed.data.requestedPlan === "Team" ? 249 : 99);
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
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
