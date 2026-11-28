import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { users, workspaceMembers } from "@/lib/server/schema";
import { getPlatformSettingsRow } from "@/lib/server/super-admin";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const patchWorkspaceSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  monthlyBudgetUsd: z.number().min(50).max(1_000_000).optional(),
  todayTokenLimit: z.number().min(100_000).max(1_000_000_000).optional(),
  emergencyPaused: z.boolean().optional(),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const [
    ws,
    depts,
    ags,
    provs,
    apprs,
    alts,
    auds,
    logs,
    projs,
    tasks,
    ghInst,
    sbxRuns,
    activeSbx,
    discordConn,
    questions,
    hrEvals,
    trainingProps,
    kDocs,
    connectors,
    invoices,
    platformSettings,
    skills,
    skillAssignments,
  ] = await Promise.all([
    tenant.workspace.get(),
    tenant.departments.list(),
    tenant.agents.list(),
    tenant.providers.list(),
    tenant.approvals.list(),
    tenant.alerts.list(),
    tenant.auditLogs.list({ limit: 100 }),
    tenant.usageLogs.list(),
    tenant.projects.list(),
    tenant.projectTasks.list(),
    tenant.githubInstallations.getActive(),
    tenant.sandboxRuns.list(20),
    tenant.sandboxRuns.countActive(),
    tenant.discordConnections.get(),
    tenant.humanQuestions.list(),
    tenant.hrEvaluations.list(),
    tenant.trainingProposals.list(),
    tenant.knowledgeDocs.list(),
    tenant.mcpConnectors.list(),
    tenant.workspaceInvoices.list(),
    getPlatformSettingsRow(),
    tenant.workspaceSkills.list(),
    tenant.agentSkills.listAll(),
  ]);

  // Real workspace team members from MySQL (never mock NovaCraft members)
  let realTeamMembers: {
    id: string;
    name: string;
    email: string;
    role: "Owner" | "Admin" | "Approver" | "Viewer";
    twoFactorEnabled: boolean;
    lastActive: string;
  }[] = [
    {
      id: session.userId,
      name: session.name,
      email: session.email,
      role: session.role,
      twoFactorEnabled: session.totpEnabled,
      lastActive: "Online now",
    },
  ];
  const db = getMysqlDb();
  if (db) {
    const memberRows = await db
      .select({
        id: workspaceMembers.id,
        role: workspaceMembers.role,
        userId: users.id,
        name: users.name,
        email: users.email,
        totpEnabled: users.totpEnabled,
        lastLoginAt: users.lastLoginAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, session.workspaceId));
    if (memberRows.length > 0) {
      realTeamMembers = memberRows.map((m) => ({
        id: m.userId,
        name: m.name,
        email: m.email,
        role: m.role,
        twoFactorEnabled: m.totpEnabled,
        lastActive:
          m.userId === session.userId
            ? "Online now"
            : m.lastLoginAt
            ? m.lastLoginAt.toLocaleDateString()
            : "Never",
      }));
    }
  }

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const thirtyDaysAgo = Date.now() - 30 * 86_400_000;
  const realTodayTokens = logs
    .filter((l) => l.createdAt.getTime() >= startOfDay.getTime())
    .reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
  const realMonthlySpentUsd = Number(
    logs
      .filter((l) => l.createdAt.getTime() >= thirtyDaysAgo && l.authMethod === "api_key")
      .reduce((s, l) => s + l.costUsd, 0)
      .toFixed(2)
  );

  return NextResponse.json({
    driver: tenant.driver,
    teamMembers: realTeamMembers,
    currentUser: {
      id: session.userId,
      name: session.name,
      email: session.email,
      role: session.role,
      isSuperAdmin: session.isSuperAdmin,
    },
    platformAnnouncement: platformSettings.announcementBanner,
    workspace: ws,
    departments: depts,
    agents: ags,
    providers: provs.map((p) => ({
      id: p.id,
      providerId: p.provider,
      authMethod: p.authMethod,
      status: p.cliSessionStatus,
      apiKeyMasked: p.maskedPreview ?? undefined,
      accountEmail: p.accountEmail ?? undefined,
      subscriptionPlan: p.subscriptionPlan ?? undefined,
      expiresAt: p.expiresAt?.toISOString() ?? "Active Key (Permanent)",
      updatedAt: p.updatedAt.toISOString(),
    })),
    approvals: apprs,
    alerts: alts,
    projects: projs.map((p) => ({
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
    projectTasks: tasks.map((t) => ({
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
    githubInstallation: ghInst
      ? {
          id: ghInst.id,
          installationId: ghInst.installationId,
          org: ghInst.org,
          accountType: ghInst.accountType,
          status: ghInst.status,
          connectedRepos: ghInst.connectedRepos,
          updatedAt: ghInst.updatedAt.toISOString(),
        }
      : null,
    sandboxSummary: {
      activeSandboxes: activeSbx,
      maxSandboxes: Math.max(1, Number(process.env.WORKER_CONCURRENCY || "2")),
      runs: sbxRuns.map((r) => ({
        id: r.id,
        taskId: r.taskId,
        projectId: r.projectId,
        agentId: r.agentId,
        containerId: r.containerId,
        mode: r.mode,
        status: r.status,
        branchName: r.branchName,
        diskUsedMb: r.diskUsedMb,
        exitSummary: r.exitSummary,
        startedAt: r.startedAt.toISOString(),
        destroyedAt: r.destroyedAt?.toISOString() ?? null,
      })),
    },
    discordConnection: discordConn
      ? {
          id: discordConn.id,
          guildId: discordConn.guildId,
          guildName: discordConn.guildName,
          approvalsChannelId: discordConn.approvalsChannelId,
          updatesChannelId: discordConn.updatesChannelId,
          jarvisChannelId: discordConn.jarvisChannelId,
          connected: discordConn.connected,
          lastHeartbeatAt: discordConn.lastHeartbeatAt?.toISOString() ?? null,
        }
      : null,
    questions: questions.map((q) => ({
      id: q.id,
      agentId: q.agentId,
      taskId: q.taskId,
      question: q.question,
      context: q.context,
      options: q.optionsJson ?? undefined,
      status: q.status === "answered" ? "answered" : "open",
      answer: q.answer ?? undefined,
      answeredBy: q.answeredBy ?? undefined,
      askedAt: q.createdAt.toISOString(),
      answeredAt: q.answeredAt?.toISOString(),
    })),
    hrEvaluations: hrEvals,
    trainingRequests: trainingProps.map((tp) => ({
      id: tp.id,
      agentId: tp.agentId,
      proposedBy: tp.proposedBy === "jarvis" ? "Jarvis (CEO)" : "HR Evaluator",
      title: tp.diffSummary,
      reason: tp.reason,
      beforeScore: Math.round(tp.beforeScore),
      afterScore: Math.round(tp.afterScore),
      status: tp.status === "rejected" ? "rolled_back" : tp.status,
      versionFrom: tp.proposedPromptPatchJson.versionFrom,
      versionTo: tp.proposedPromptPatchJson.versionTo,
      createdAt: tp.createdAt.toISOString(),
      proposedChanges: tp.proposedPromptPatchJson.proposedChanges ?? [],
      goldenTasks: tp.proposedPromptPatchJson.goldenTasks ?? [],
    })),
    knowledgeDocs: kDocs.map((d) => ({
      id: d.id,
      title: d.title,
      category:
        d.category === "coding_standard"
          ? "Coding Standards"
          : d.category === "project_memory" || d.category === "feedback_memory"
          ? "Project Memory"
          : "Runbooks",
      updatedAt: d.updatedAt.toISOString(),
      sizeKb: Math.max(1, Math.round(Buffer.byteLength(d.content, "utf8") / 1024)),
      author: session.name,
      summary: d.content.slice(0, 120),
      content: d.content,
    })),
    mcpConnectors: connectors.map((c) => ({
      id: c.id,
      type: c.slug,
      name: c.name,
      connected: c.status === "connected",
      checklistApproved: Object.values(c.scopeMatrixJson).every((d) => d !== "hold"),
      permissions: Object.keys(c.scopeMatrixJson),
      lastSync: c.lastSyncAt?.toISOString() ?? "Never",
    })),
    invoices: invoices.map((inv) => ({
      id: inv.id,
      date: inv.periodLabel,
      amountUsd: inv.amountUsd,
      status: inv.status === "paid" ? "Paid" : "Upcoming",
      plan: ws?.plan ?? "Team",
    })),
    skills: skills.map((sk) => ({
      id: sk.id,
      slug: sk.slug,
      name: sk.name,
      description: sk.description,
      category: sk.category,
      sourceType: sk.sourceType,
      sourceRef: sk.sourceRef,
      skillMarkdown: sk.skillMarkdown,
      requiredTools: sk.requiredToolsJson,
      securityStatus: sk.securityStatus,
      version: sk.version,
      assignedAgentIds: skillAssignments
        .filter((a) => a.skillId === sk.id && a.enabled)
        .map((a) => a.agentId),
      createdAt: sk.createdAt.toISOString(),
    })),
    auditLog: auds.map((r) => ({
      id: r.id,
      timestamp: r.createdAt.toISOString(),
      actor: r.actor,
      action: r.action,
      target: r.target,
      approvedBy:
        (typeof r.metadata?.approvedBy === "string" && r.metadata.approvedBy) ||
        `${r.actor} (Verified Session)`,
      channel: "Dashboard" as const,
    })),
    usageSummary: {
      totalLogs: logs.length,
      todayTokens: realTodayTokens,
      monthlySpentUsd: realMonthlySpentUsd,
      apiSpendUsd: Number(
        logs
          .filter((l) => l.authMethod === "api_key")
          .reduce((s, l) => s + l.costUsd, 0)
          .toFixed(4)
      ),
      apiTokens: logs
        .filter((l) => l.authMethod === "api_key")
        .reduce((s, l) => s + l.inputTokens + l.outputTokens, 0),
      cliTokens: logs
        .filter((l) => l.authMethod === "cli_oauth")
        .reduce((s, l) => s + l.inputTokens + l.outputTokens, 0),
    },
  });
}

export async function PATCH(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = patchWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid workspace patch" }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const updated = await tenant.workspace.update({
      name: parsed.data.name,
      monthlyBudgetUsd: parsed.data.monthlyBudgetUsd,
      dailyTokenLimit: parsed.data.todayTokenLimit,
      companyPaused: parsed.data.emergencyPaused,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "WORKSPACE_UPDATED",
      target: updated.name,
      metadata: parsed.data,
    });

    return NextResponse.json({ ok: true, workspace: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
