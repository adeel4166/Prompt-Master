import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { assertNotProtectedBranch, openPullRequestAndApproval } from "@/lib/server/github";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const createPrSchema = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1),
  agentId: z.string().min(1),
  branchName: z.string().min(1),
  title: z.string().min(3).max(200),
  body: z.string().default(""),
  risk: z.enum(["yellow", "red"]).default("yellow"),
  evidenceIds: z.array(z.string()).default([]),
  diffSummary: z.string().default("Automated agent change verified in ephemeral sandbox."),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const raw = await request.json();
    const parsed = createPrSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid PR payload" }, { status: 400 });
    }

    // Hard block direct push / PR head on main/master
    try {
      assertNotProtectedBranch(parsed.data.branchName);
    } catch (branchErr) {
      return NextResponse.json({ error: (branchErr as Error).message }, { status: 403 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const [project, agent] = await Promise.all([
      tenant.projects.getById(parsed.data.projectId),
      tenant.agents.getById(parsed.data.agentId),
    ]);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

    const res = await openPullRequestAndApproval({
      workspaceId: session.workspaceId,
      projectId: project.id,
      taskId: parsed.data.taskId,
      agentId: parsed.data.agentId,
      departmentId: agent?.departmentId ?? project.departmentIds[0] ?? "dept-eng",
      repoFullName: project.repoFullName,
      baseBranch: project.defaultBranch || "main",
      headBranch: parsed.data.branchName,
      title: parsed.data.title,
      body: parsed.data.body,
      risk: parsed.data.risk,
      evidenceIds: parsed.data.evidenceIds,
      diffSummary: parsed.data.diffSummary,
      actor: agent?.name ?? session.name,
    });

    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return errorResponse(err);
  }
}
