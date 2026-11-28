import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const notifSchema = z.object({
  key: z.enum(["approvals", "stuckAgents", "budgetWarnings", "weeklyReports"]),
  channel: z.enum(["dashboard", "discord", "email"]),
  value: z.boolean(),
});

const inviteSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  role: z.enum(["Owner", "Admin", "Approver", "Viewer"]),
});

export async function PATCH(request: Request) {
  const session = await requireSession();
  const body = await request.json();
  const parsed = notifSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid notification preference" }, { status: 400 });

  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "NOTIFICATION_SETTING_UPDATED",
    target: `${parsed.data.key}.${parsed.data.channel}`,
    metadata: parsed.data,
  });
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  const session = await requireSession();
  const body = await request.json();
  const parsed = inviteSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid invite payload" }, { status: 400 });

  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "TEAM_MEMBER_INVITED",
    target: `${parsed.data.email} (${parsed.data.role})`,
  });
  return NextResponse.json({ ok: true, member: parsed.data }, { status: 201 });
}
