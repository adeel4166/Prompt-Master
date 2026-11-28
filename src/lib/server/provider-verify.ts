import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import type { AIProviderId } from "@/lib/types";

const execFileAsync = promisify(execFile);
const VERIFY_TIMEOUT_MS = 8000;

export interface LiveRateLimitHeaders {
  rpmLimit: string | null;
  rpmRemaining: string | null;
  tpmLimit: string | null;
  tpmRemaining: string | null;
  resetAt: string | null;
}

export type ProviderKeyVerification =
  | { ok: true; detail: string; rateLimits: LiveRateLimitHeaders }
  | { ok: false; error: string; httpStatus: number | null };

const EMPTY_LIMITS: LiveRateLimitHeaders = {
  rpmLimit: null,
  rpmRemaining: null,
  tpmLimit: null,
  tpmRemaining: null,
  resetAt: null,
};

function readRateLimitHeaders(res: Response): LiveRateLimitHeaders {
  const h = res.headers;
  return {
    rpmLimit: h.get("x-ratelimit-limit-requests") || h.get("anthropic-ratelimit-requests-limit"),
    rpmRemaining: h.get("x-ratelimit-remaining-requests") || h.get("anthropic-ratelimit-requests-remaining"),
    tpmLimit: h.get("x-ratelimit-limit-tokens") || h.get("anthropic-ratelimit-tokens-limit"),
    tpmRemaining: h.get("x-ratelimit-remaining-tokens") || h.get("anthropic-ratelimit-tokens-remaining"),
    resetAt: h.get("x-ratelimit-reset-requests") || h.get("anthropic-ratelimit-requests-reset"),
  };
}

async function extractProviderError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const j = JSON.parse(text) as {
      error?: string | { message?: string };
      message?: string;
      detail?: string | { message?: string; status?: string };
      err_msg?: string;
    };
    const msg =
      (typeof j.error === "string" ? j.error : j.error?.message) ||
      j.message ||
      (typeof j.detail === "string" ? j.detail : j.detail?.message) ||
      j.err_msg;
    if (msg) return `HTTP ${res.status}: ${String(msg).slice(0, 200)}`;
  } catch {
    // not JSON
  }
  return `HTTP ${res.status}${text ? `: ${text.slice(0, 160)}` : ""}`;
}

/** Returns true for values that are display masks (e.g. "sk-ant-...abcd"), which can never be a real key. */
export function looksLikeMaskedPreview(value: string): boolean {
  return value.includes("••") || value.includes("...") || value.includes("***");
}

/**
 * Validates an API key against the real provider API with a read-only, zero-cost endpoint.
 * There is no "format ok" success path: either the provider accepts the key or an error is returned.
 */
export async function verifyProviderApiKey(provider: AIProviderId, rawKey: string): Promise<ProviderKeyVerification> {
  const key = rawKey.trim();
  if (!key) return { ok: false, error: "API key is empty.", httpStatus: null };
  if (looksLikeMaskedPreview(key)) {
    return { ok: false, error: "This looks like a masked key preview, not the full API key.", httpStatus: null };
  }

  let url: string;
  const headers: Record<string, string> = {};
  switch (provider) {
    case "anthropic":
      url = "https://api.anthropic.com/v1/models?limit=1";
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      break;
    case "openai":
      url = "https://api.openai.com/v1/models";
      headers["Authorization"] = `Bearer ${key}`;
      break;
    case "google":
      url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";
      headers["x-goog-api-key"] = key;
      break;
    case "elevenlabs":
      url = "https://api.elevenlabs.io/v1/user";
      headers["xi-api-key"] = key;
      break;
    case "deepgram":
      url = "https://api.deepgram.com/v1/projects";
      headers["Authorization"] = `Token ${key}`;
      break;
    case "cartesia":
      url = "https://api.cartesia.ai/voices?limit=1";
      headers["X-API-Key"] = key;
      headers["Cartesia-Version"] = "2024-06-10";
      break;
    default:
      return { ok: false, error: `Unsupported provider "${provider}".`, httpStatus: null };
  }

  try {
    const res = await fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS) });
    if (res.ok) {
      return { ok: true, detail: `${provider} API accepted the key.`, rateLimits: readRateLimitHeaders(res) };
    }
    const error = await extractProviderError(res);
    // ElevenLabs keys scoped without `user_read` are valid but get 401 missing_permissions on /v1/user.
    if (provider === "elevenlabs" && res.status === 401 && /missing_permissions/i.test(error)) {
      return { ok: true, detail: "ElevenLabs API accepted the key (restricted scopes).", rateLimits: EMPTY_LIMITS };
    }
    return { ok: false, error: `${provider} rejected the key — ${error}`, httpStatus: res.status };
  } catch (err) {
    const e = err as Error;
    const reason = e.name === "TimeoutError" || e.name === "AbortError" ? `timed out after ${VERIFY_TIMEOUT_MS}ms` : e.message;
    return { ok: false, error: `Could not reach ${provider} API: ${reason}`, httpStatus: null };
  }
}

/* ------------------------------------------------------------------------------------------------
 * HOST CLI SESSIONS
 * The claude / codex / gemini CLIs store their OAuth login in the HOME directory of the OS user
 * running this server. On a shared multi-tenant host that login belongs to the server operator,
 * so tenant workspaces must NEVER silently inherit it. Linking a workspace to the host CLI login is
 * only possible when the operator explicitly opts in with ALLOW_HOST_CLI_AUTH=true.
 * ---------------------------------------------------------------------------------------------- */

export function hostCliAuthAllowed(): boolean {
  return process.env.ALLOW_HOST_CLI_AUTH === "true";
}

export const HOST_CLI_AUTH_DISABLED_MESSAGE =
  "CLI subscription login is disabled on this server: the installed CLIs are signed in with the server operator's own account, which tenant workspaces must not inherit. Connect an API key instead (operators can opt in with ALLOW_HOST_CLI_AUTH=true on single-tenant installs).";

export type CliProvider = "anthropic" | "openai" | "google";

export interface CliSpec {
  provider: CliProvider;
  binary: string;
  installCmd: string;
  loginArgs: string[];
  loginCmdDisplay: string;
  credPaths: string[];
}

export function getCliSpec(provider: CliProvider): CliSpec {
  const home = os.homedir();
  if (provider === "anthropic") {
    return {
      provider,
      binary: "claude",
      installCmd: "npm install -g @anthropic-ai/claude-code",
      loginArgs: ["login"],
      loginCmdDisplay: "claude login",
      credPaths: [path.join(home, ".claude", ".credentials.json")],
    };
  }
  if (provider === "openai") {
    return {
      provider,
      binary: "codex",
      installCmd: "npm install -g @openai/codex",
      loginArgs: ["login", "--device-auth"],
      loginCmdDisplay: "codex login --device-auth",
      credPaths: [path.join(home, ".codex", "auth.json")],
    };
  }
  return {
    provider,
    binary: "gemini",
    installCmd: "npm install -g @google/gemini-cli",
    loginArgs: [],
    loginCmdDisplay: "gemini",
    credPaths: [path.join(home, ".gemini", "oauth_creds.json")],
  };
}

/**
 * Minimal environment for spawning CLIs: never forward this process's environment, which can
 * contain platform secrets (API keys, bot tokens, database URLs).
 */
export function buildCliChildEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: Record<string, string> = {
    NODE_ENV: "production",
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: os.homedir(),
    LANG: process.env.LANG ?? "C.UTF-8",
    TERM: "dumb",
    NO_COLOR: "1",
  };
  return { ...env, ...extra } as NodeJS.ProcessEnv;
}

export async function detectCliBinary(spec: CliSpec): Promise<{ installed: boolean; binaryPath: string | null; version: string | null }> {
  let binaryPath: string | null = null;
  try {
    const { stdout } = await execFileAsync(process.platform === "win32" ? "where" : "which", [spec.binary], {
      timeout: 3000,
    });
    binaryPath = stdout.split(/\r?\n/)[0]?.trim() || null;
  } catch {
    binaryPath = null;
  }
  let version: string | null = null;
  if (binaryPath) {
    try {
      const { stdout } = await execFileAsync(spec.binary, ["--version"], {
        timeout: 5000,
        env: buildCliChildEnv(),
        shell: process.platform === "win32",
      });
      version = stdout.trim().split(/\r?\n/)[0] || null;
    } catch {
      version = null;
    }
  }
  return { installed: Boolean(binaryPath), binaryPath, version };
}

function readJsonFile(p: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function decodeJwtPayload(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return null;
  }
}

export interface HostCliSessionInfo {
  credentialsPresent: boolean;
  accountEmail: string | null;
  subscriptionPlan: string | null;
}

/**
 * Reads real metadata (email, plan) from the CLI's own credential files. Never invents values.
 * No session expiry is reported: the files only hold short-lived access-token expiries that the CLI
 * refreshes automatically, so they are not a meaningful "session expires at" value.
 */
export function readHostCliSessionInfo(spec: CliSpec): HostCliSessionInfo {
  const home = os.homedir();
  const credentialsPresent = spec.credPaths.some((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).size > 2;
    } catch {
      return false;
    }
  });
  const info: HostCliSessionInfo = { credentialsPresent, accountEmail: null, subscriptionPlan: null };
  if (!credentialsPresent) return info;

  if (spec.provider === "anthropic") {
    const creds = readJsonFile(spec.credPaths[0]) as { claudeAiOauth?: { subscriptionType?: string } } | null;
    if (creds?.claudeAiOauth?.subscriptionType) info.subscriptionPlan = `Claude ${creds.claudeAiOauth.subscriptionType}`;
    const cfg = readJsonFile(path.join(home, ".claude.json")) as { oauthAccount?: { emailAddress?: string } } | null;
    info.accountEmail = cfg?.oauthAccount?.emailAddress ?? null;
  } else if (spec.provider === "openai") {
    const auth = readJsonFile(spec.credPaths[0]) as { tokens?: { id_token?: string } } | null;
    const claims = decodeJwtPayload(auth?.tokens?.id_token);
    if (claims) {
      if (typeof claims.email === "string") info.accountEmail = claims.email;
      const authClaims = claims["https://api.openai.com/auth"] as { chatgpt_plan_type?: string } | undefined;
      if (authClaims?.chatgpt_plan_type) info.subscriptionPlan = `ChatGPT ${authClaims.chatgpt_plan_type}`;
    }
  } else {
    const accounts = readJsonFile(path.join(home, ".gemini", "google_accounts.json")) as { active?: string } | null;
    info.accountEmail = accounts?.active ?? null;
  }
  return info;
}

/**
 * Proves the host CLI session actually works by running the real binary non-interactively.
 * - codex: `codex login status` (exit 0 only when signed in)
 * - claude / gemini: a minimal headless prompt (`-p`), which fails if the login is missing/expired.
 */
export async function verifyHostCliSession(spec: CliSpec): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
  const args =
    spec.provider === "openai"
      ? ["login", "status"]
      : spec.provider === "anthropic"
      ? ["-p", "Reply with the single word OK."]
      : ["-p", "Reply with the single word OK."];
  const extra: Record<string, string> = spec.provider === "google" ? { GOOGLE_GENAI_USE_GCA: "true" } : {};
  try {
    const { stdout, stderr } = await execFileAsync(spec.binary, args, {
      timeout: 90_000,
      env: buildCliChildEnv(extra),
      cwd: os.tmpdir(),
      maxBuffer: 1024 * 1024,
      shell: process.platform === "win32",
    });
    const out = `${stdout}\n${stderr}`.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "").trim();
    if (spec.provider === "openai" && /not logged in/i.test(out)) {
      return { ok: false, error: `codex reports it is not logged in: ${out.slice(0, 200)}` };
    }
    return { ok: true, output: out.slice(0, 500) };
  } catch (err) {
    const e = err as Error & { stdout?: string; stderr?: string; killed?: boolean };
    const out = `${e.stdout ?? ""}\n${e.stderr ?? ""}`.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "").trim();
    return {
      ok: false,
      error: e.killed
        ? `${spec.binary} did not respond within 90s.`
        : `${spec.binary} session check failed: ${(out || e.message).slice(0, 300)}`,
    };
  }
}
