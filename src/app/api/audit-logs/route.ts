import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

/**
 * IMMUTABLE APPEND-ONLY AUDIT LOG ENDPOINT (MySQL 8+)
 * Only GET is permitted. PUT, PATCH, and DELETE return 405 Method Not Allowed.
 */
export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const rows = await tenant.auditLogs.list({ limit: 200 });

  const auditLog = rows.map((r) => ({
    id: r.id,
    timestamp: r.createdAt.toISOString(),
    actor: r.actor,
    action: r.action,
    target: r.target,
    approvedBy:
      (typeof r.metadata?.approvedBy === "string" && r.metadata.approvedBy) ||
      `${r.actor} (Verified Session)`,
    channel:
      (r.metadata?.channel === "Discord" ||
        r.metadata?.channel === "API" ||
        r.metadata?.channel === "System"
        ? r.metadata.channel
        : "Dashboard") as "Dashboard" | "Discord" | "API" | "System",
  }));

  return NextResponse.json({ auditLog, immutable: true, driver: tenant.driver });
}

export async function PUT() {
  return NextResponse.json({ error: "audit_logs is append-only; UPDATE is prohibited." }, { status: 405 });
}

export async function PATCH() {
  return NextResponse.json({ error: "audit_logs is append-only; UPDATE is prohibited." }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ error: "audit_logs is append-only; DELETE is prohibited." }, { status: 405 });
}
