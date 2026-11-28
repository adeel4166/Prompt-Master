import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import type { AIAuthMethod } from "@/lib/types";
import { errorResponse } from "@/lib/server/http-errors";
import { getUsageOverview, parseUsageQuery } from "@/lib/server/usage-analytics";

export const dynamic = "force-dynamic";


export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const url = new URL(request.url);
    // FinOps Control Center: ?provider=all|claude|gemini|codex&range=7d|14d|30d
    if (url.searchParams.has("range") || url.searchParams.has("provider")) {
      return NextResponse.json(await getUsageOverview(session.workspaceId, parseUsageQuery(url)));
    }
    // Legacy shape (?days=) used by the workspace store.
    const daysParam = Number(url.searchParams.get("days") ?? "30");
    const days = Number.isFinite(daysParam) && daysParam > 0 ? Math.min(90, daysParam) : 30;
    const authParam = url.searchParams.get("authMethod");
    const authMethod: AIAuthMethod | undefined =
      authParam === "api_key" || authParam === "cli_oauth" ? authParam : undefined;

    const since = new Date(Date.now() - days * 86_400_000);
    const tenant = withWorkspaceScope(session.workspaceId);
    const [ws, logs] = await Promise.all([
      tenant.workspace.get(),
      tenant.usageLogs.list({ since, authMethod }),
    ]);

    const totals = logs.reduce(
      (acc, l) => {
        const tok = l.inputTokens + l.outputTokens;
        acc.totalTokens += tok;
        acc.cachedTokens += l.cachedTokens;
        acc.totalRuntimeMs += l.runtimeMs;
        if (l.authMethod === "api_key") {
          acc.apiKeyTokens += tok;
          acc.apiKeyCostUsd += l.costUsd;
        } else {
          acc.cliSubscriptionTokens += tok;
        }
        return acc;
      },
      {
        totalTokens: 0,
        cachedTokens: 0,
        apiKeyTokens: 0,
        apiKeyCostUsd: 0,
        cliSubscriptionTokens: 0,
        totalRuntimeMs: 0,
      }
    );

    return NextResponse.json({
      driver: tenant.driver,
      days,
      monthlyBudgetUsd: ws?.monthlyBudgetUsd ?? null,
      dailyTokenLimit: ws?.dailyTokenLimit ?? null,
      totals: {
        ...totals,
        apiKeyCostUsd: Number(totals.apiKeyCostUsd.toFixed(4)),
      },
      logs: logs.slice(0, 100),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
