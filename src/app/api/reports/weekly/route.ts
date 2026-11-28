import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

/**
 * Generates a real downloadable Weekly Executive Report (Markdown or JSON)
 * computed from live MySQL tables scoped to the verified workspace session.
 */
export async function GET(request: Request) {
  const session = await requireSession();
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "json" ? "json" : "md";

  const tenant = withWorkspaceScope(session.workspaceId);
  const [ws, depts, ags, tasks, apprs, logs, runs, evals] = await Promise.all([
    tenant.workspace.get(),
    tenant.departments.list(),
    tenant.agents.list(),
    tenant.projectTasks.list(),
    tenant.approvals.list(),
    tenant.usageLogs.list(),
    tenant.sandboxRuns.list(50),
    tenant.hrEvaluations.list(),
  ]);

  const generatedAt = new Date().toISOString();
  const apiSpendUsd = Number(
    logs.filter((l) => l.authMethod === "api_key").reduce((s, l) => s + l.costUsd, 0).toFixed(2)
  );
  const totalTokens = logs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
  const completedTasks = tasks.filter((t) => t.kanbanStage === "done" || t.kanbanStage === "in_review");
  const avgHrScore = Math.round(
    ags.reduce((s, a) => s + a.score, 0) / Math.max(1, ags.length)
  );

  const reportPayload = {
    generatedAt,
    workspace: ws?.name ?? "Workspace",
    plan: ws?.plan ?? "Team",
    summary: {
      departments: depts.length,
      agents: ags.length,
      avgHrScore,
      tasksInReviewOrDone: completedTasks.length,
      totalTasks: tasks.length,
      pendingApprovals: apprs.filter((a) => a.status === "pending").length,
      sandboxRuns: runs.length,
      totalTokens,
      apiSpendUsd,
      storageUsedGb: ws?.storageUsedGb ?? 0,
      storageQuotaGb: ws?.storageQuotaGb ?? 100,
    },
    hrEvaluationsCount: evals.length,
  };

  if (format === "json") {
    return new NextResponse(JSON.stringify(reportPayload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="weekly-executive-report-${generatedAt.slice(0, 10)}.json"`,
      },
    });
  }

  const md = [
    `# Weekly Executive Report — ${reportPayload.workspace}`,
    `Generated: ${generatedAt} | Plan: **${reportPayload.plan}**`,
    "",
    "## 1. Operational KPIs",
    `- **Departments:** ${reportPayload.summary.departments}`,
    `- **Hired Agents:** ${reportPayload.summary.agents} (Avg HR Brief Score: **${avgHrScore}/100**)`,
    `- **Delivery Velocity:** ${completedTasks.length}/${tasks.length} tasks in Review/Done`,
    `- **Pending Approvals:** ${reportPayload.summary.pendingApprovals}`,
    `- **Ephemeral Sandbox Runs:** ${runs.length}`,
    "",
    "## 2. FinOps & Resource Quotas",
    `- **Total Tokens Processed:** ${totalTokens.toLocaleString()}`,
    `- **Direct BYOK API Spend:** $${apiSpendUsd.toFixed(2)} (Budget: $${ws?.monthlyBudgetUsd ?? 1200}/mo)`,
    `- **Isolated Storage:** ${reportPayload.summary.storageUsedGb} GB / ${reportPayload.summary.storageQuotaGb} GB`,
    "",
    "## 3. Agent Health Roster",
    ...ags.map((a) => `- **${a.name}** (${a.role}, ${a.level}): Score ${a.score}/100 · Status \`${a.status}\``),
    "",
  ].join("\n");

  return new NextResponse(md, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="weekly-executive-report-${generatedAt.slice(0, 10)}.md"`,
    },
  });
}
