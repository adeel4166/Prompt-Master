import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import {
  detectCliBinary,
  getCliSpec,
  hostCliAuthAllowed,
  readHostCliSessionInfo,
  verifyProviderApiKey,
  type LiveRateLimitHeaders,
} from "@/lib/server/provider-verify";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

type LlmProvider = "anthropic" | "openai" | "google";

const PROVIDER_CONFIG: Record<LlmProvider, { name: string; loginCmd: string; installCmd: string }> = {
  anthropic: { name: "Anthropic Claude", loginCmd: "claude login", installCmd: "npm install -g @anthropic-ai/claude-code" },
  openai: { name: "OpenAI ChatGPT / Codex", loginCmd: "codex login --device-auth", installCmd: "npm install -g @openai/codex" },
  google: { name: "Google Gemini", loginCmd: "gemini", installCmd: "npm install -g @google/gemini-cli" },
};

/** Same model -> provider routing as the AI gateway (gpt-* / o-series -> OpenAI, gemini-* -> Google, else Anthropic). */
function providerForModel(model: string): LlmProvider {
  const m = model.toLowerCase();
  if (m.startsWith("gpt-") || /^o\d/.test(m) || m.includes("codex")) return "openai";
  if (m.startsWith("gemini")) return "google";
  return "anthropic";
}

const EMPTY_LIMITS: LiveRateLimitHeaders = {
  rpmLimit: null,
  rpmRemaining: null,
  tpmLimit: null,
  tpmRemaining: null,
  resetAt: null,
};

/**
 * Per-provider usage & live rate limits.
 * - Token / cost / request figures are aggregated from real `usage_logs` rows.
 * - Rate limits come only from the provider's own response headers on a live, authenticated call;
 *   when the provider does not return them (or no key is connected) the values are `null` (UI shows "—").
 * - There is no per-provider daily token quota enforced by the platform, so `dailyTokenLimit` /
 *   `remainingTodayTokens` are `null` rather than an invented number.
 */
export async function GET() {
  try {
    const session = await requireSession();
    const tenant = withWorkspaceScope(session.workspaceId);
    const now = Date.now();
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const thirtyDaysAgo = new Date(now - 30 * 86_400_000);
    const oneHourAgo = now - 3_600_000;

    const [connRows, monthLogs] = await Promise.all([
      tenant.providers.list(),
      tenant.usageLogs.list({ since: thirtyDaysAgo }),
    ]);
    const allowHostCli = hostCliAuthAllowed();

    const results = await Promise.all(
      (["anthropic", "openai", "google"] as LlmProvider[]).map(async (pid) => {
        const cfg = PROVIDER_CONFIG[pid];
        const row = connRows.find((r) => r.provider === pid) ?? null;
        const connected = Boolean(row && row.cliSessionStatus !== "disconnected" && row.encryptedSecret);

        const providerLogs = monthLogs.filter((l) => providerForModel(l.model) === pid);
        const todayLogs = providerLogs.filter((l) => l.createdAt.getTime() >= startOfDay.getTime());
        const hourLogs = providerLogs.filter((l) => l.createdAt.getTime() >= oneHourAgo);

        const todayTokens = todayLogs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
        const monthTokens = providerLogs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
        const todayCostUsd = Number(todayLogs.reduce((s, l) => s + l.costUsd, 0).toFixed(4));
        const monthCostUsd = Number(providerLogs.reduce((s, l) => s + l.costUsd, 0).toFixed(4));

        const spec = getCliSpec(pid);
        const binary = await detectCliBinary(spec);
        // Host CLI login state belongs to the server operator; only disclose it when explicitly allowed.
        const cliAuthenticated = allowHostCli ? readHostCliSessionInfo(spec).credentialsPresent : false;

        let liveProbed = false;
        let liveError: string | null = null;
        let rateLimits = EMPTY_LIMITS;
        if (connected && row?.authMethod === "api_key" && row.encryptedSecret) {
          try {
            const rawKey = decryptSecret(row.encryptedSecret, session.workspaceId);
            const verification = await verifyProviderApiKey(pid, rawKey);
            if (verification.ok) {
              liveProbed = true;
              rateLimits = verification.rateLimits;
            } else {
              liveError = verification.error;
            }
          } catch (err) {
            liveError = `Stored key could not be decrypted: ${(err as Error).message}`;
          }
        }

        return {
          providerId: pid,
          name: cfg.name,
          cliCommand: cfg.loginCmd,
          installCmd: cfg.installCmd,
          connected,
          status: row?.cliSessionStatus ?? "disconnected",
          authMethod: row?.authMethod ?? "api_key",
          maskedPreview: row?.maskedPreview ?? null,
          accountEmail: row?.accountEmail ?? null,
          subscriptionPlan: row?.subscriptionPlan ?? null,
          expiresAt: row?.expiresAt?.toISOString() ?? null,
          updatedAt: row?.updatedAt?.toISOString() ?? null,
          cliInstalled: binary.installed,
          cliAuthenticated,
          hostCliAuthAllowed: allowHostCli,
          stats: {
            todayTokens,
            dailyTokenLimit: null,
            remainingTodayTokens: null,
            monthTokens,
            todayCostUsd,
            monthCostUsd,
            requestsLastHour: hourLogs.length,
            requestsToday: todayLogs.length,
          },
          rateLimits: {
            liveProbed,
            liveError,
            rpmLimit: rateLimits.rpmLimit,
            rpmRemaining: rateLimits.rpmRemaining,
            tpmLimit: rateLimits.tpmLimit,
            tpmRemaining: rateLimits.tpmRemaining,
            resetAt: rateLimits.resetAt,
          },
        };
      })
    );

    return NextResponse.json({
      fetchedAt: new Date().toISOString(),
      providers: results,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
