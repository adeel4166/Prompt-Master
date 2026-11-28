import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

/**
 * Generates a real downloadable Weekly Executive Report (Markdown or JSON)
 * computed from live MySQL tables scoped to the verified workspace session.
 */
export async function GET(request: Request) {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "json" ? "json" : "md";

  const tenant = withWorkspaceScope(session.workspaceId);
  const [ws, depts, ags, tasks, apprs, logs, runs, evals] = await Promise.all([
    tenant.workspace.get(),
    tenant.departments.list(),
    tenant.agents.list(),
    tenant.projectTasks.list(),
    tenant.approvals.list(),
    tenant.usageLogs.list({ since: new Date(Date.now() - 7 * 86_400_000) }),
    tenant.sandboxRuns.list(500),
    tenant.hrEvaluations.list(),
  ]);

  if (!ws) return NextResponse.json({ error: "Workspace not found." }, { status: 404 });

  const generatedAt = new Date().toISOString();
  const weekStart = new Date(Date.now() - 7 * 86_400_000);
  const weekRuns = runs.filter((r) => r.startedAt >= weekStart);
  const apiSpendUsd = Number(
    logs.filter((l) => l.authMethod === "api_key").reduce((s, l) => s + l.costUsd, 0).toFixed(2)
  );
  const totalTokens = logs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
  const completedTasks = tasks.filter((t) => t.kanbanStage === "done" || t.kanbanStage === "in_review");
  const scored = ags.filter((a) => a.score !== null);
  const avgHrScore = scored.length > 0 ? Math.round(scored.reduce((s, a) => s + (a.score ?? 0), 0) / scored.length) : null;

  const reportPayload = {
    generatedAt,
    periodStart: weekStart.toISOString(),
    workspace: ws.name,
    plan: ws.plan,
    summary: {
      departments: depts.length,
      agents: ags.length,
      avgHrScore,
      tasksInReviewOrDone: completedTasks.length,
      totalTasks: tasks.length,
      pendingApprovals: apprs.filter((a) => a.status === "pending").length,
      sandboxRunsLast7d: weekRuns.length,
      tokensLast7d: totalTokens,
      apiSpendUsdLast7d: apiSpendUsd,
      storageUsedGb: ws.storageUsedGb,
      storageQuotaGb: ws.storageQuotaGb,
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
    `Period: ${reportPayload.periodStart.slice(0, 10)} to ${generatedAt.slice(0, 10)} | Generated: ${generatedAt} | Plan: **${reportPayload.plan}**`,
    "",
    "## 1. Operational KPIs",
    `- **Departments:** ${reportPayload.summary.departments}`,
    `- **Hired Agents:** ${reportPayload.summary.agents} (Avg HR Brief Score: **${avgHrScore === null ? "—" : `${avgHrScore}/100`}**)`,
    `- **Delivery Status (all time):** ${completedTasks.length}/${tasks.length} tasks in Review/Done`,
    `- **Pending Approvals:** ${reportPayload.summary.pendingApprovals}`,
    `- **Ephemeral Sandbox Runs (last 7 days):** ${weekRuns.length}`,
    "",
    "## 2. FinOps & Resource Quotas (last 7 days)",
    `- **Tokens Processed:** ${totalTokens.toLocaleString()}`,
    `- **Direct BYOK API Spend:** $${apiSpendUsd.toFixed(2)} (Monthly budget: $${ws.monthlyBudgetUsd}/mo)`,
    `- **Isolated Storage:** ${reportPayload.summary.storageUsedGb} GB / ${reportPayload.summary.storageQuotaGb} GB`,
    "",
    "## 3. Agent Health Roster",
    ...ags.map((a) => `- **${a.name}** (${a.role}, ${a.level}): Score ${a.score === null ? "not evaluated" : `${a.score}/100`} · Status \`${a.status}\``),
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
