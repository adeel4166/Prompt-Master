import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const execFileAsync = promisify(execFile);

type LlmProvider = "anthropic" | "openai" | "google";

const PROVIDER_CONFIG: Record<
  LlmProvider,
  {
    name: string;
    binary: string;
    loginCmd: string;
    installCmd: string;
    defaultRpmLimit: number;
    defaultDailyTokens: number;
    credPaths: () => string[];
  }
> = {
  anthropic: {
    name: "Anthropic Claude",
    binary: "claude",
    loginCmd: "claude login",
    installCmd: "npm install -g @anthropic-ai/claude-code",
    defaultRpmLimit: 50,
    defaultDailyTokens: 2_000_000,
    credPaths: () => [
      path.join(os.homedir(), ".claude", ".credentials.json"),
      path.join(os.homedir(), ".claude.json"),
    ],
  },
  openai: {
    name: "OpenAI ChatGPT / Codex",
    binary: "codex",
    loginCmd: "codex login --device-auth",
    installCmd: "npm install -g @openai/codex",
    defaultRpmLimit: 60,
    defaultDailyTokens: 2_000_000,
    credPaths: () => [
      path.join(os.homedir(), ".codex", "auth.json"),
      path.join(os.homedir(), ".config", "codex", "auth.json"),
    ],
  },
  google: {
    name: "Google Gemini",
    binary: "gemini",
    loginCmd: "gemini",
    installCmd: "npm install -g @google/gemini-cli",
    defaultRpmLimit: 60,
    defaultDailyTokens: 2_000_000,
    credPaths: () => [
      path.join(os.homedir(), ".gemini", "oauth_creds.json"),
      path.join(os.homedir(), ".gemini", "google_accounts.json"),
      path.join(os.homedir(), ".config", "gemini", "oauth_creds.json"),
    ],
  },
};

function matchesProviderModel(provider: LlmProvider, model: string): boolean {
  const m = model.toLowerCase();
  if (provider === "anthropic") return m.includes("claude") || m.includes("anthropic");
  if (provider === "openai") return m.includes("gpt") || m.includes("o1") || m.includes("o3") || m.includes("codex") || m.includes("openai");
  return m.includes("gemini") || m.includes("google");
}

async function probeCliInstalled(binary: string): Promise<boolean> {
  try {
    await execFileAsync(process.platform === "win32" ? "where" : "which", [binary], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function probeLiveRateLimits(
  provider: LlmProvider,
  rawKey: string
): Promise<{
  reachable: boolean;
  rpmLimit: string | null;
  rpmRemaining: string | null;
  tpmLimit: string | null;
  tpmRemaining: string | null;
  resetAt: string | null;
}> {
  if (!rawKey || rawKey.length < 16 || rawKey.includes("demo") || rawKey.includes("••")) {
    return { reachable: false, rpmLimit: null, rpmRemaining: null, tpmLimit: null, tpmRemaining: null, resetAt: null };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    let url = "https://api.openai.com/v1/models";
    const headers: Record<string, string> = {};
    if (provider === "anthropic") {
      url = "https://api.anthropic.com/v1/models";
      headers["x-api-key"] = rawKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (provider === "openai") {
      headers["Authorization"] = `Bearer ${rawKey}`;
    } else {
      url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(rawKey)}`;
    }
    const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
    clearTimeout(timer);

    return {
      reachable: res.ok,
      rpmLimit:
        res.headers.get("x-ratelimit-limit-requests") ||
        res.headers.get("anthropic-ratelimit-requests-limit"),
      rpmRemaining:
        res.headers.get("x-ratelimit-remaining-requests") ||
        res.headers.get("anthropic-ratelimit-requests-remaining"),
      tpmLimit:
        res.headers.get("x-ratelimit-limit-tokens") ||
        res.headers.get("anthropic-ratelimit-tokens-limit"),
      tpmRemaining:
        res.headers.get("x-ratelimit-remaining-tokens") ||
        res.headers.get("anthropic-ratelimit-tokens-remaining"),
      resetAt:
        res.headers.get("x-ratelimit-reset-requests") ||
        res.headers.get("anthropic-ratelimit-requests-reset"),
    };
  } catch {
    return { reachable: false, rpmLimit: null, rpmRemaining: null, tpmLimit: null, tpmRemaining: null, resetAt: null };
  }
}

export async function GET() {
  try {
    const session = await requireSession();
    const tenant = withWorkspaceScope(session.workspaceId);
    const [ws, connRows, allLogs] = await Promise.all([
      tenant.workspace.get(),
      tenant.providers.list(),
      tenant.usageLogs.list(),
    ]);

    const now = Date.now();
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const oneHourAgo = now - 3_600_000;
    const thirtyDaysAgo = now - 30 * 86_400_000;

    const perProviderDailyCap = Math.max(
      250_000,
      Math.round((ws?.dailyTokenLimit ?? 1_500_000) / 3)
    );

    const results = await Promise.all(
      (["anthropic", "openai", "google"] as LlmProvider[]).map(async (pid) => {
        const cfg = PROVIDER_CONFIG[pid];
        const row = connRows.find((r) => r.provider === pid) ?? null;
        const providerLogs = allLogs.filter((l) => matchesProviderModel(pid, l.model));

        const todayLogs = providerLogs.filter((l) => l.createdAt.getTime() >= startOfDay.getTime());
        const hourLogs = providerLogs.filter((l) => l.createdAt.getTime() >= oneHourAgo);
        const monthLogs = providerLogs.filter((l) => l.createdAt.getTime() >= thirtyDaysAgo);

        const todayTokens = todayLogs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
        const monthTokens = monthLogs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
        const todayCostUsd = Number(todayLogs.reduce((s, l) => s + l.costUsd, 0).toFixed(4));
        const monthCostUsd = Number(monthLogs.reduce((s, l) => s + l.costUsd, 0).toFixed(4));
        const remainingTodayTokens = Math.max(0, perProviderDailyCap - todayTokens);

        const cliInstalled = await probeCliInstalled(cfg.binary);
        const cliAuthenticated = cfg.credPaths().some((p) => {
          try {
            return fs.existsSync(p) && fs.statSync(p).size > 2;
          } catch {
            return false;
          }
        });

        let rateLimits = {
          reachable: false,
          rpmLimit: null as string | null,
          rpmRemaining: null as string | null,
          tpmLimit: null as string | null,
          tpmRemaining: null as string | null,
          resetAt: null as string | null,
        };

        if (row && row.cliSessionStatus !== "disconnected" && row.authMethod === "api_key" && row.encryptedSecret) {
          try {
            const rawKey = decryptSecret(row.encryptedSecret, session.workspaceId);
            rateLimits = await probeLiveRateLimits(pid, rawKey);
          } catch {
            // ignore decrypt error
          }
        }

        return {
          providerId: pid,
          name: cfg.name,
          cliCommand: cfg.loginCmd,
          installCmd: cfg.installCmd,
          connected: Boolean(row && row.cliSessionStatus !== "disconnected"),
          status: row?.cliSessionStatus ?? "disconnected",
          authMethod: row?.authMethod ?? "api_key",
          maskedPreview: row?.maskedPreview ?? null,
          accountEmail: row?.accountEmail ?? null,
          subscriptionPlan: row?.subscriptionPlan ?? null,
          expiresAt: row?.expiresAt?.toISOString() ?? null,
          updatedAt: row?.updatedAt?.toISOString() ?? null,
          cliInstalled,
          cliAuthenticated,
          stats: {
            todayTokens,
            dailyTokenLimit: perProviderDailyCap,
            remainingTodayTokens,
            monthTokens,
            todayCostUsd,
            monthCostUsd,
            requestsLastHour: hourLogs.length,
            requestsToday: todayLogs.length,
          },
          rateLimits: {
            liveProbed: rateLimits.reachable,
            rpmLimit: rateLimits.rpmLimit ?? `${cfg.defaultRpmLimit}/min`,
            rpmRemaining: rateLimits.rpmRemaining ?? `${Math.max(0, cfg.defaultRpmLimit - hourLogs.length)}`,
            tpmLimit: rateLimits.tpmLimit ?? `${(perProviderDailyCap / 1000).toFixed(0)}k/day`,
            tpmRemaining: rateLimits.tpmRemaining ?? `${(remainingTodayTokens / 1000).toFixed(0)}k`,
            resetAt: rateLimits.resetAt ?? "Rolling 60s / Daily UTC",
          },
        };
      })
    );

    return NextResponse.json({
      fetchedAt: new Date().toISOString(),
      providers: results,
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
