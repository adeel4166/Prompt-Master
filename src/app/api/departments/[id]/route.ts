import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const patchDeptSchema = z.object({
  paused: z.boolean().optional(),
  tokenLimit: z.number().int().min(100_000).max(500_000_000).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchDeptSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid department patch" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const updated = await tenant.departments.update(id, {
      paused: parsed.data.paused,
      dailyTokenLimit: parsed.data.tokenLimit,
    });
    if (!updated) return NextResponse.json({ error: "Department not found" }, { status: 404 });
    if (typeof parsed.data.paused === "boolean") {
      await tenant.agents.setStatusByDepartment(id, parsed.data.paused ? "stopped" : "working");
    }
    await tenant.auditLogs.insert({
      actor: session.name,
      action: "DEPARTMENT_UPDATED",
      target: updated.name,
      metadata: parsed.data,
    });
    return NextResponse.json({ department: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
