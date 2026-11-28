import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const deptControlSchema = z.object({
  paused: z.boolean().optional(),
  dailyTokenLimit: z.number().int().min(100_000).max(500_000_000).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = deptControlSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid department control payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const updated = await tenant.departments.update(id, parsed.data);
    if (!updated) {
      return NextResponse.json({ error: "Department not found" }, { status: 404 });
    }

    if (typeof parsed.data.paused === "boolean") {
      await tenant.agents.setStatusByDepartment(id, parsed.data.paused ? "stopped" : "working");
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action:
        typeof parsed.data.paused === "boolean"
          ? parsed.data.paused
            ? "DEPARTMENT_PAUSED"
            : "DEPARTMENT_RESUMED"
          : "DEPARTMENT_LIMIT_UPDATED",
      target: updated.name,
      metadata: parsed.data,
    });

    return NextResponse.json({ ok: true, department: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
