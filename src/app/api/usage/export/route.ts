import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import { getUsageLedger, parseUsageQuery } from "@/lib/server/usage-analytics";

export const dynamic = "force-dynamic";

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV export of the AI run & token ledger for the selected provider/range/filters. */
export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const query = parseUsageQuery(new URL(request.url));
    const rows = await getUsageLedger(session.workspaceId, query);
    const header = [
      "timestamp", "agent", "department", "project", "provider", "model", "auth_mode", "input_tokens", "output_tokens",
      "cached_tokens", "duration_sec", "cost_usd", "api_list_value_usd", "status", "routed_from",
    ];
    const lines = [header.join(",")];
    for (const r of rows) {
      lines.push(
        [r.timestamp, r.agentName, r.departmentName, r.projectName, r.provider, r.model, r.authMode, r.inputTokens, r.outputTokens,
          r.cachedTokens, r.durationSec, r.costUsd, r.apiValueUsd, r.status, r.routedFrom].map(csvCell).join(",")
      );
    }
    const name = `ai-usage-${query.provider}-${query.range}d-${new Date().toISOString().slice(0, 10)}.csv`;
    return new Response(lines.join("\n") + "\n", {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
