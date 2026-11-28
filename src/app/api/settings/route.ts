import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { eq } from "drizzle-orm";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { getMysqlDb } from "@/lib/server/db";
import { workspaces } from "@/lib/server/schema";
import { errorResponse } from "@/lib/server/http-errors";

const DEFAULT_NOTIFICATIONS = {
  approvals: { dashboard: true, discord: true, email: true },
  stuckAgents: { dashboard: true, discord: true, email: false },
  budgetWarnings: { dashboard: true, discord: true, email: true },
  weeklyReports: { dashboard: true, discord: false, email: true },
};

async function readNotificationSettings(workspaceId: string) {
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  const rows = await db
    .select({ n: workspaces.notificationSettings })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  const stored = rows[0]?.n ?? {};
  const merged: Record<string, Record<string, boolean>> = {};
  for (const [k, v] of Object.entries(DEFAULT_NOTIFICATIONS)) merged[k] = { ...v, ...(stored[k] ?? {}) };
  return merged;
}

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  return NextResponse.json({ notificationSettings: await readNotificationSettings(session.workspaceId) });
}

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
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const body = await request.json();
  const parsed = notifSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid notification preference" }, { status: 400 });

  const current = await readNotificationSettings(session.workspaceId);
  current[parsed.data.key] = { ...current[parsed.data.key], [parsed.data.channel]: parsed.data.value };
  await getMysqlDb()!
    .update(workspaces)
    .set({ notificationSettings: current })
    .where(eq(workspaces.id, session.workspaceId));

  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "NOTIFICATION_SETTING_UPDATED",
    target: `${parsed.data.key}.${parsed.data.channel}`,
    metadata: parsed.data,
  });
  return NextResponse.json({ ok: true, notificationSettings: current });
}

export async function POST(request: Request) {
  try {
    await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const body = await request.json().catch(() => null);
  const parsed = inviteSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid invite payload" }, { status: 400 });
  // Team invitations (invite tokens, accept flow, multi-member workspaces) are not implemented yet.
  // Return an honest error instead of pretending the member was invited.
  return NextResponse.json(
    { error: "Team invitations are not available yet. Each workspace currently has a single Owner account." },
    { status: 501 }
  );
}
