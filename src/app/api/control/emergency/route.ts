import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const emergencySchema = z.object({
  paused: z.boolean(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = emergencySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "paused boolean is required" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const ws = await tenant.workspace.update({ companyPaused: parsed.data.paused });
    await tenant.departments.setAllPaused(parsed.data.paused);
    await tenant.agents.setAllStatus(parsed.data.paused ? "stopped" : "working");

    await tenant.auditLogs.insert({
      actor: session.name,
      action: parsed.data.paused ? "EMERGENCY_KILL_SWITCH_ACTIVATED" : "EMERGENCY_KILL_SWITCH_RESUMED",
      target: ws.name,
      metadata: { companyPaused: parsed.data.paused },
    });

    return NextResponse.json({ ok: true, companyPaused: ws.companyPaused });
  } catch (err) {
    return errorResponse(err);
  }
}
