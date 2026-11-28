import { execFile } from "child_process";
import os from "os";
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
 * CLI BINARIES
 * Sign-in state is never read from this server's own HOME: every workspace signs the CLI in with its
 * own subscription in an isolated CLI home — see ./cli-sessions.ts.
 * ---------------------------------------------------------------------------------------------- */

export type { CliProvider } from "./cli-sessions";
import type { CliProvider } from "./cli-sessions";

export interface CliSpec {
  provider: CliProvider;
  binary: string;
  installCmd: string;
}

export function getCliSpec(provider: CliProvider): CliSpec {
  if (provider === "anthropic") return { provider, binary: "claude", installCmd: "npm install -g @anthropic-ai/claude-code" };
  if (provider === "openai") return { provider, binary: "codex", installCmd: "npm install -g @openai/codex" };
  return { provider, binary: "gemini", installCmd: "npm install -g @google/gemini-cli" };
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
        env: { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: os.tmpdir(), NO_COLOR: "1", NODE_ENV: "production" } as NodeJS.ProcessEnv,
      });
      version = stdout.trim().split(/\r?\n/)[0] || null;
    } catch {
      version = null;
    }
  }
  return { installed: Boolean(binaryPath), binaryPath, version };
}
