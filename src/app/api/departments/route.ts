import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { enforceDepartmentQuota } from "@/lib/server/quota-guard";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const createDeptSchema = z.object({
  name: z.string().min(1).max(120),
  purpose: z.string().min(1).max(500),
  monthlyBudgetUsd: z.number().min(50).max(500_000),
  tokenLimit: z.number().int().min(100_000).max(500_000_000),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const departments = await tenant.departments.list();
  return NextResponse.json({ departments });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createDeptSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid department payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const quota = await enforceDepartmentQuota(session.workspaceId);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.error, upgradeUrl: quota.upgradeUrl },
        { status: 402 }
      );
    }
    const existing = await tenant.departments.list();
    const colors = ["indigo", "cyan", "teal", "emerald", "violet", "amber"];
    const dept = await tenant.departments.create({
      id: `dept-${crypto.randomBytes(4).toString("hex")}`,
      name: parsed.data.name,
      purpose: parsed.data.purpose,
      paused: false,
      dailyTokenLimit: parsed.data.tokenLimit,
      monthlyBudgetUsd: parsed.data.monthlyBudgetUsd,
      roomColor: colors[existing.length % colors.length],
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "DEPARTMENT_CREATED",
      target: dept.name,
      metadata: { departmentId: dept.id, dailyTokenLimit: dept.dailyTokenLimit },
    });

    return NextResponse.json({ ok: true, department: dept }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
