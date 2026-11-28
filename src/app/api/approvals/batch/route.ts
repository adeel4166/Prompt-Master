import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const batchSchema = z.object({ ids: z.array(z.string().min(1)).min(1) });

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = batchSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid batch payload" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const approvedIds: string[] = [];
    for (const id of parsed.data.ids) {
      const item = await tenant.approvals.getById(id);
      if (item && item.status === "pending" && item.risk !== "red") {
        await tenant.approvals.updateStatus(id, "approved");
        await tenant.auditLogs.insert({
          actor: session.name,
          action: "APPROVAL_BATCH_APPROVED",
          target: `${item.id} — ${item.title}`,
        });
        approvedIds.push(id);
      }
    }
    return NextResponse.json({ approvedIds });
  } catch (err) {
    return errorResponse(err);
  }
}
