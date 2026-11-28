import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const createTaskSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(3).max(200),
  description: z.string().min(1).max(2000),
  priority: z.enum(["low", "medium", "high", "critical"]).default("medium"),
  assignedAgentId: z.string().optional(),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const [projects, tasks] = await Promise.all([
    tenant.projects.list(),
    tenant.projectTasks.list(),
  ]);

  return NextResponse.json({
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      repo: p.repoFullName,
      branch: p.defaultBranch,
      status: p.status,
      storageMb: p.storageMb,
      departmentIds: p.departmentIds,
      qualityGates: p.qualityGates,
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      projectId: t.projectId,
      title: t.title,
      description: t.description,
      column: t.kanbanStage,
      assigneeAgentId: t.assignedAgentId ?? "",
      priority: t.priority,
      branchName: t.branchName ?? undefined,
      prNumber: t.prNumber ?? undefined,
      prUrl: t.prUrl ?? undefined,
      qualityGateStatus: t.qualityGateStatus ?? undefined,
      evidenceIds: t.evidenceIds,
      updatedAt: t.updatedAt.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createTaskSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid task payload" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const project = await tenant.projects.getById(parsed.data.projectId);
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });

    const created = await tenant.projectTasks.create({
      id: `task-${crypto.randomBytes(4).toString("hex")}`,
      projectId: project.id,
      title: parsed.data.title.trim(),
      description: parsed.data.description.trim(),
      kanbanStage: "backlog",
      priority: parsed.data.priority,
      assignedAgentId: parsed.data.assignedAgentId ?? null,
      branchName: null,
      prNumber: null,
      prUrl: null,
      qualityGateStatus: null,
      evidenceIds: [],
      reworkCount: 0,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "PROJECT_TASK_CREATED",
      target: `${created.id}: ${created.title}`,
      metadata: { projectId: project.id },
    });

    return NextResponse.json({
      ok: true,
      task: {
        id: created.id,
        projectId: created.projectId,
        title: created.title,
        description: created.description,
        column: created.kanbanStage,
        assigneeAgentId: created.assignedAgentId ?? "",
        priority: created.priority,
        updatedAt: created.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
