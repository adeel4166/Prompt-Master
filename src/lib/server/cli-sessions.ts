import { execFile, spawn, type ChildProcess } from "child_process";
import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import type { CliSessionSecretPayload } from "./crypto";

/* ------------------------------------------------------------------------------------------------
 * PER-WORKSPACE CLI SUBSCRIPTION SESSIONS
 *
 * Every workspace signs the official CLI (claude / codex / gemini) in with ITS OWN subscription
 * account. Each workspace + provider gets a private, isolated CLI home directory
 * (CLI_SESSIONS_DIR/<workspaceId>/<provider>, mode 0700), and every CLI process runs with HOME /
 * CODEX_HOME / CLAUDE_CONFIG_DIR pointed at it and a minimal environment. The server operator's own
 * CLI login in /root is therefore never read, inherited or used by a tenant.
 *
 *  - Claude:  `claude setup-token` (Claude Pro/Max) → long-lived OAuth token, stored AES-256-GCM
 *             encrypted in MySQL and passed to the CLI as CLAUDE_CODE_OAUTH_TOKEN.
 *  - Codex:   `codex login --device-auth` (ChatGPT Plus/Pro) → auth.json in the workspace CODEX_HOME.
 *  - Gemini:  Google sign-in with an authorization code → oauth_creds.json in the workspace HOME.
 * Credential files are also kept as an encrypted backup in MySQL and restored if the disk copy is lost.
 * ---------------------------------------------------------------------------------------------- */

const execFileAsync = promisify(execFile);

export type CliProvider = "anthropic" | "openai" | "google";

export const CLI_BINARY: Record<CliProvider, string> = { anthropic: "claude", openai: "codex", google: "gemini" };

export const CLI_LOGIN_COMMAND: Record<CliProvider, string> = {
  anthropic: "claude setup-token",
  openai: "codex login --device-auth",
  google: "gemini (Login with Google)",
};

/**
 * CLI subscription sign-ins the upstream vendor has shut down. Google ended Gemini CLI "Login with Google"
 * for personal accounts (free, Google AI Pro, Google AI Ultra) on 2026-06-18: the Code Assist backend answers
 * every request with "This client is no longer supported for Gemini Code Assist for individuals".
 * Gemini keeps working in Prompt Master through a Gemini API key (BYOK).
 */
export const CLI_DISCONTINUED: Partial<Record<CliProvider, string>> = {
  google:
    "Google has shut down Gemini CLI sign-in for personal Google accounts (free, Google AI Pro and Ultra), so a Google subscription can no longer be used here. Use the API Key (BYOK) tab instead: create a Gemini API key at https://aistudio.google.com/apikey and paste it there.",
};

/** Credential files (relative to the workspace CLI home) that make up a signed-in session. */
const CRED_FILES: Record<CliProvider, string[]> = {
  anthropic: [],
  openai: [".codex/auth.json"],
  google: [".gemini/oauth_creds.json", ".gemini/google_accounts.json"],
};

const LOGIN_TTL_MS = 10 * 60_000;
const MAX_PENDING_LOGINS = 25;
const CODE_RESULT_TIMEOUT_MS = 90_000;

function sessionsBaseDir(): string {
  return process.env.CLI_SESSIONS_DIR || "/var/lib/prompt-master/cli-sessions";
}

export function workspaceCliHome(workspaceId: string, provider: CliProvider): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) throw new Error("Invalid workspace id for CLI session.");
  return path.join(sessionsBaseDir(), workspaceId, provider);
}

export async function ensureWorkspaceCliHome(workspaceId: string, provider: CliProvider): Promise<string> {
  const base = sessionsBaseDir();
  await fsp.mkdir(base, { recursive: true, mode: 0o700 });
  await fsp.chmod(base, 0o700).catch(() => {});
  const home = workspaceCliHome(workspaceId, provider);
  await fsp.mkdir(home, { recursive: true, mode: 0o700 });
  await fsp.chmod(path.dirname(home), 0o700).catch(() => {});
  await fsp.mkdir(path.join(home, "work"), { recursive: true, mode: 0o700 });
  if (provider === "openai") await fsp.mkdir(path.join(home, ".codex"), { recursive: true, mode: 0o700 });
  if (provider === "google") {
    const dir = path.join(home, ".gemini");
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const settings = path.join(dir, "settings.json");
    if (!fs.existsSync(settings)) {
      await fsp.writeFile(
        settings,
        JSON.stringify({ security: { auth: { selectedType: "oauth-personal" } }, general: { disableAutoUpdate: true } }, null, 2),
        { mode: 0o600 }
      );
    }
  }
  return home;
}

export async function wipeWorkspaceCliHome(workspaceId: string, provider: CliProvider): Promise<void> {
  await fsp.rm(workspaceCliHome(workspaceId, provider), { recursive: true, force: true }).catch(() => {});
}

/** Minimal, isolated environment: never forwards this server's secrets or the operator's HOME. */
export function workspaceCliEnv(provider: CliProvider, home: string, oauthToken?: string): NodeJS.ProcessEnv {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    USER: "promptmaster",
    LANG: process.env.LANG ?? "C.UTF-8",
    TERM: "xterm-256color",
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    TMPDIR: os.tmpdir(),
  };
  for (const k of ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"]) {
    if (process.env[k]) env[k] = process.env[k] as string;
  }
  if (provider === "anthropic") {
    env.CLAUDE_CONFIG_DIR = path.join(home, ".claude");
    env.DISABLE_AUTOUPDATER = "1";
    env.DISABLE_TELEMETRY = "1";
    if (oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  } else if (provider === "openai") {
    env.CODEX_HOME = path.join(home, ".codex");
  } else {
    env.GOOGLE_GENAI_USE_GCA = "true";
    env.GEMINI_CLI_TRUST_WORKSPACE = "true";
    env.NO_BROWSER = "true";
  }
  return env as NodeJS.ProcessEnv;
}

/** Strips terminal escape sequences (CSI, OSC, charset switches) and carriage returns. */
export function stripAnsi(s: string): string {
  return s
    // TUIs position words with cursor moves instead of spaces; keep them readable.
    .replace(/\x1B\[\d*[CG]/g, " ")
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, "")
    .replace(/\x1B\[[0-9;?<>=]*[ -/]*[@-~]/g, "")
    .replace(/\x1B[()][A-Za-z0-9]/g, "")
    .replace(/\x1B[=>78MDEc]/g, "")
    .replace(/\r/g, "");
}

function readJson(p: string): unknown {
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

export function hasCredFiles(provider: CliProvider, home: string): boolean {
  const files = CRED_FILES[provider];
  if (files.length === 0) return false;
  const p = path.join(home, files[0]);
  try {
    return fs.existsSync(p) && fs.statSync(p).size > 2;
  } catch {
    return false;
  }
}

export function snapshotCredFiles(provider: CliProvider, home: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of CRED_FILES[provider]) {
    try {
      out[rel] = fs.readFileSync(path.join(home, rel), "utf8");
    } catch {
      // optional file
    }
  }
  return out;
}

async function restoreCredFiles(provider: CliProvider, home: string, files: Record<string, string> | undefined): Promise<void> {
  if (!files) return;
  for (const rel of CRED_FILES[provider]) {
    const content = files[rel];
    if (!content) continue;
    const target = path.join(home, rel);
    if (fs.existsSync(target)) continue;
    await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fsp.writeFile(target, content, { mode: 0o600 });
  }
}

export interface CliAccountInfo {
  accountEmail: string | null;
  subscriptionPlan: string | null;
}

/** Reads real account metadata from the workspace's own credential files (never the host's). */
export function readWorkspaceAccountInfo(provider: CliProvider, home: string): CliAccountInfo {
  const info: CliAccountInfo = { accountEmail: null, subscriptionPlan: null };
  if (provider === "openai") {
    const auth = readJson(path.join(home, ".codex", "auth.json")) as { tokens?: { id_token?: string } } | null;
    const claims = decodeJwtPayload(auth?.tokens?.id_token);
    if (claims) {
      if (typeof claims.email === "string") info.accountEmail = claims.email;
      const authClaims = claims["https://api.openai.com/auth"] as { chatgpt_plan_type?: string } | undefined;
      if (authClaims?.chatgpt_plan_type) info.subscriptionPlan = `ChatGPT ${authClaims.chatgpt_plan_type}`;
    }
  } else if (provider === "google") {
    const accounts = readJson(path.join(home, ".gemini", "google_accounts.json")) as { active?: string } | null;
    info.accountEmail = accounts?.active ?? null;
    info.subscriptionPlan = "Gemini Code Assist (Google account)";
  } else {
    info.subscriptionPlan = "Claude subscription (Pro/Max)";
  }
  return info;
}

export function isClaudeOauthToken(value: string): boolean {
  return /^sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}$/.test(value.trim());
}

/* ------------------------------------------------------------------------------------------------
 * Running the CLI headlessly with a workspace session
 * ---------------------------------------------------------------------------------------------- */

export type CliRunResult = { ok: true; text: string } | { ok: false; error: string };

function redact(s: string): string {
  return s
    .replace(/sk-ant-[A-Za-z0-9_-]{10,}/g, "sk-ant-[redacted]")
    .replace(/(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, "[redacted-jwt]")
    .replace(/ya29\.[A-Za-z0-9_-]{10,}/g, "[redacted-google-token]");
}

/**
 * Executes the real CLI in headless mode with the workspace's isolated session.
 * Throws nothing: returns a typed error when the session is missing or the CLI fails.
 */
export async function runWorkspaceCli(opts: {
  workspaceId: string;
  provider: CliProvider;
  meta: CliSessionSecretPayload;
  prompt: string;
  timeoutMs: number;
  /**
   * Real system prompt. For Claude it replaces Claude Code's built-in coding-assistant prompt
   * (and tools are turned off) so the model answers as the caller's persona, not as a CLI agent.
   * Codex/Gemini have no headless system-prompt flag, so it is prepended to the input instead.
   */
  systemPrompt?: string;
  /** Model id passed to the Claude CLI (`--model`) or Codex CLI (`-m`). Ignored by Gemini. */
  model?: string;
  /** Images for the prompt. Claude gets them as stream-json image blocks, Codex via `-i <file>`. */
  images?: { mediaType: string; base64: string }[];
  /**
   * Live text as the model writes it. Claude streams real token deltas
   * (stream-json + --include-partial-messages). Codex/Gemini have no streaming mode, so they
   * deliver the whole reply at the end (the caller handles that).
   */
  onDelta?: (text: string) => void;
}): Promise<CliRunResult> {
  const { workspaceId, provider, meta, timeoutMs, systemPrompt, model, onDelta } = opts;
  const images = opts.images ?? [];
  const prompt =
    systemPrompt && provider !== "anthropic" ? `${systemPrompt}\n\n${opts.prompt}` : opts.prompt;
  if (meta.kind !== "workspace") {
    return {
      ok: false,
      error: `This ${CLI_BINARY[provider]} CLI connection was linked to the server's own login, which is no longer allowed. Sign in again with your own subscription in Settings → AI Providers.`,
    };
  }
  const home = await ensureWorkspaceCliHome(workspaceId, provider);
  if (provider === "anthropic") {
    if (!meta.oauth_token) return { ok: false, error: "Claude CLI session has no OAuth token. Sign in again with Claude." };
  } else {
    await restoreCredFiles(provider, home, meta.cred_files);
    if (!hasCredFiles(provider, home)) {
      return { ok: false, error: `${CLI_BINARY[provider]} CLI session files are missing. Sign in again in Settings → AI Providers.` };
    }
  }

  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "pm-cli-"));
  const lastMessageFile = path.join(scratch, ".last-message.txt");
  const binary = CLI_BINARY[provider];
  const imageFiles: string[] = [];
  if (provider === "openai") {
    for (const [i, img] of images.entries()) {
      const ext = img.mediaType.split("/")[1]?.replace("jpeg", "jpg") || "png";
      const f = path.join(scratch, `attachment-${i + 1}.${ext}`);
      await fsp.writeFile(f, Buffer.from(img.base64, "base64"));
      imageFiles.push(f);
    }
  }
  // Claude: images need structured input, so switch to stream-json for that call.
  const claudeStreamInput = provider === "anthropic" && images.length > 0;
  // stream-json output: needed for image input, and to deliver live text deltas.
  const claudeStream = provider === "anthropic" && (claudeStreamInput || Boolean(onDelta));
  const args =
    provider === "anthropic"
      ? [
          "-p",
          "--tools",
          "",
          "--strict-mcp-config",
          "--setting-sources",
          "",
          "--no-session-persistence",
          ...(systemPrompt ? ["--system-prompt", systemPrompt] : []),
          ...(model ? ["--model", model] : []),
          ...(claudeStreamInput ? ["--input-format", "stream-json"] : []),
          ...(claudeStream ? ["--output-format", "stream-json", "--verbose"] : []),
          ...(claudeStream && onDelta ? ["--include-partial-messages"] : []),
        ]
      : provider === "openai"
      ? [
          "exec",
          ...(model ? ["-m", model] : []),
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "--ephemeral",
          "--color",
          "never",
          "-o",
          lastMessageFile,
          ...imageFiles.flatMap((f) => ["-i", f]),
          "-",
        ]
      : ["-p", "Respond as instructed in the input above."];

  try {
    const result = await new Promise<CliRunResult & { stdout?: string }>((resolve) => {
      let stdout = "";
      let stderr = "";
      let done = false;
      const finish = (val: CliRunResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const child = spawn(binary, args, {
        cwd: scratch,
        stdio: ["pipe", "pipe", "pipe"],
        env: workspaceCliEnv(provider, home, meta.oauth_token),
      });
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        finish({ ok: false, error: `${binary} CLI timed out after ${Math.round(timeoutMs / 1000)}s.` });
      }, timeoutMs);
      let lineBuf = "";
      child.stdout?.on("data", (d: Buffer) => {
        const chunk = d.toString("utf8");
        stdout += chunk;
        if (!claudeStream || !onDelta) return;
        lineBuf += chunk;
        let nl: number;
        while ((nl = lineBuf.indexOf("\n")) >= 0) {
          const line = lineBuf.slice(0, nl).trim();
          lineBuf = lineBuf.slice(nl + 1);
          if (!line.startsWith("{")) continue;
          try {
            const ev = JSON.parse(line) as { type?: string; event?: { type?: string; delta?: { type?: string; text?: string } } };
            if (ev.type === "stream_event" && ev.event?.type === "content_block_delta" && ev.event.delta?.type === "text_delta" && ev.event.delta.text) {
              onDelta(ev.event.delta.text);
            }
          } catch {
            // not a complete JSON event
          }
        }
      });
      child.stderr?.on("data", (d: Buffer) => {
        stderr += d.toString("utf8");
      });
      child.on("error", (err) => finish({ ok: false, error: `Failed to start ${binary} CLI: ${err.message}` }));
      child.on("close", (code) => {
        let text = stripAnsi(stdout)
          .replace(/^Loaded cached credentials\.?$/gm, "")
          .trim();
        if (claudeStream) {
          // stream-json: take the final "result" event.
          let resultText = "";
          let isError = false;
          for (const line of stdout.split("\n")) {
            const l = line.trim();
            if (!l.startsWith("{")) continue;
            try {
              const ev = JSON.parse(l) as { type?: string; result?: string; is_error?: boolean };
              if (ev.type === "result") {
                resultText = String(ev.result ?? "");
                isError = Boolean(ev.is_error);
              }
            } catch {
              // ignore partial lines
            }
          }
          if (isError) {
            finish({ ok: false, error: `${binary} CLI error: ${redact(resultText).slice(0, 600)}` });
            return;
          }
          text = resultText.trim();
        }
        if (provider === "openai") {
          try {
            const last = fs.readFileSync(lastMessageFile, "utf8").trim();
            if (last) text = last;
          } catch {
            // fall back to stdout
          }
        }
        if (code === 0 && text.length > 0) {
          finish({ ok: true, text });
        } else {
          const detail = redact(stripAnsi(stderr || stdout || "no output").trim()).slice(-600);
          finish({ ok: false, error: `${binary} CLI exited with code ${code}: ${detail}` });
        }
      });
      child.stdin?.on("error", () => {});
      if (claudeStreamInput) {
        const content = [
          ...images.map((img) => ({
            type: "image",
            source: { type: "base64", media_type: img.mediaType, data: img.base64 },
          })),
          { type: "text", text: prompt },
        ];
        child.stdin?.write(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
      } else {
        child.stdin?.write(prompt);
      }
      child.stdin?.end();
    });
    return result;
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/** Proves the workspace session works with a tiny real prompt through the official CLI. */
export async function verifyWorkspaceCli(
  workspaceId: string,
  provider: CliProvider,
  meta: CliSessionSecretPayload
): Promise<CliRunResult> {
  return runWorkspaceCli({
    workspaceId,
    provider,
    meta,
    prompt: "Reply with the single word OK and nothing else.",
    timeoutMs: 120_000,
  });
}

/* ------------------------------------------------------------------------------------------------
 * Interactive login flows (kept in memory of the web process; one per workspace + provider)
 * ---------------------------------------------------------------------------------------------- */

export type CliLoginState = "waiting_for_user" | "verifying" | "succeeded" | "failed";

interface PendingLogin {
  id: string;
  workspaceId: string;
  provider: CliProvider;
  home: string;
  child: ChildProcess;
  raw: string;
  authUrl: string | null;
  deviceCode: string | null;
  needsCode: boolean;
  state: CliLoginState;
  oauthToken: string | null;
  error: string | null;
  exitCode: number | null;
  startedAt: number;
  ttlTimer: NodeJS.Timeout;
}

export interface CliLoginView {
  loginId: string;
  provider: CliProvider;
  state: CliLoginState;
  authUrl: string | null;
  deviceCode: string | null;
  needsCode: boolean;
  error: string | null;
  terminalOutput: string;
  expiresAt: string;
}

const globalStore = globalThis as unknown as { __pmCliLogins?: Map<string, PendingLogin> };
function logins(): Map<string, PendingLogin> {
  if (!globalStore.__pmCliLogins) globalStore.__pmCliLogins = new Map();
  return globalStore.__pmCliLogins;
}

const loginKey = (workspaceId: string, provider: CliProvider) => `${workspaceId}:${provider}`;

function killLogin(p: PendingLogin) {
  clearTimeout(p.ttlTimer);
  try {
    if (p.child.exitCode === null) p.child.kill("SIGTERM");
  } catch {}
  setTimeout(() => {
    try {
      if (p.child.exitCode === null) p.child.kill("SIGKILL");
    } catch {}
  }, 3000).unref();
}

export function cancelCliLogin(workspaceId: string, provider: CliProvider): void {
  const key = loginKey(workspaceId, provider);
  const p = logins().get(key);
  if (p) {
    killLogin(p);
    logins().delete(key);
  }
}

function terminalText(p: PendingLogin): string {
  const clean = redact(stripAnsi(p.raw))
    .split("\n")
    .map((l) => l.replace(/[│╭╮╰╯─]+/g, "").trimEnd())
    .map((l) => l.replace(/ {2,}/g, " "))
    // drop splash-screen art and other non-text lines
    .filter((l) => l.trim().length > 0 && /[A-Za-z]{3,}/.test(l) && !/^[\s░▒▓█▄▀▌▐*.\-�]+$/.test(l))
    .join("\n");
  return clean.slice(-1500);
}

function viewOf(p: PendingLogin): CliLoginView {
  return {
    loginId: p.id,
    provider: p.provider,
    state: p.state,
    authUrl: p.authUrl,
    deviceCode: p.deviceCode,
    needsCode: p.needsCode,
    error: p.error,
    terminalOutput: terminalText(p),
    expiresAt: new Date(p.startedAt + LOGIN_TTL_MS).toISOString(),
  };
}

export function getCliLogin(workspaceId: string, provider: CliProvider): PendingLogin | null {
  return logins().get(loginKey(workspaceId, provider)) ?? null;
}

export function getCliLoginView(workspaceId: string, provider: CliProvider): CliLoginView | null {
  const p = getCliLogin(workspaceId, provider);
  return p ? viewOf(p) : null;
}

function parseLoginOutput(p: PendingLogin) {
  const raw = p.raw;
  const clean = stripAnsi(raw);
  if (!p.authUrl) {
    if (p.provider === "anthropic") {
      const osc = raw.match(/\x1B\]8;[^;]*;(https:\/\/[^\x07\x1B]+)/);
      const plain = clean.match(/https:\/\/(?:claude\.ai|claude\.com|console\.anthropic\.com|platform\.claude\.com)\/[^\s"'<>]*oauth[^\s"'<>]*/i);
      p.authUrl = osc?.[1] ?? plain?.[0] ?? null;
    } else if (p.provider === "google") {
      const m = clean.match(/https:\/\/accounts\.google\.com\/o\/oauth2\/[^\s"'<>]+/);
      p.authUrl = m?.[0] ?? null;
    } else {
      const m = clean.match(/https:\/\/auth\.openai\.com\/[^\s"'<>]+/);
      p.authUrl = m?.[0] ?? null;
    }
  }
  if (p.provider === "openai" && !p.deviceCode) {
    const m = clean.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4,6})\b/);
    p.deviceCode = m?.[1] ?? null;
  }
  if (p.provider === "anthropic" && !p.oauthToken) {
    const m = clean.match(/sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,}/);
    if (m) p.oauthToken = m[0];
  }
}

function spawnLoginProcess(provider: CliProvider, home: string): ChildProcess {
  const env = workspaceCliEnv(provider, home);
  const cwd = path.join(home, "work");
  if (provider === "openai") {
    return spawn("codex", ["login", "--device-auth"], { cwd, env: { ...env, NO_COLOR: "1", TERM: "dumb" }, stdio: ["pipe", "pipe", "pipe"] });
  }
  // claude setup-token and gemini are full-screen TUIs: run them in a pseudo-terminal via util-linux `script`.
  // The command strings are constants — no user input reaches the shell.
  const cmd =
    provider === "anthropic"
      ? "stty cols 4000 rows 60 2>/dev/null; exec claude setup-token"
      : "stty cols 4000 rows 60 2>/dev/null; exec gemini";
  return spawn("script", ["-qfec", cmd, "/dev/null"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
}

/**
 * Starts the official CLI login for this workspace in its isolated home and waits until the CLI
 * prints its sign-in URL (and device code for Codex).
 */
export async function startCliLogin(workspaceId: string, provider: CliProvider): Promise<CliLoginView> {
  cancelCliLogin(workspaceId, provider);
  if (logins().size >= MAX_PENDING_LOGINS) {
    throw new Error("Too many CLI sign-ins are in progress on this server. Try again in a few minutes.");
  }
  // Fresh home for a fresh login so stale or half-written credentials can never be picked up.
  await wipeWorkspaceCliHome(workspaceId, provider);
  const home = await ensureWorkspaceCliHome(workspaceId, provider);
  const child = spawnLoginProcess(provider, home);

  const p: PendingLogin = {
    id: crypto.randomUUID(),
    workspaceId,
    provider,
    home,
    child,
    raw: "",
    authUrl: null,
    deviceCode: null,
    needsCode: provider !== "openai",
    state: "waiting_for_user",
    oauthToken: null,
    error: null,
    exitCode: null,
    startedAt: Date.now(),
    ttlTimer: setTimeout(() => {
      const cur = logins().get(loginKey(workspaceId, provider));
      if (cur && cur.id === p.id) {
        killLogin(cur);
        logins().delete(loginKey(workspaceId, provider));
      }
    }, LOGIN_TTL_MS),
  };
  p.ttlTimer.unref();
  logins().set(loginKey(workspaceId, provider), p);

  const onData = (d: Buffer) => {
    p.raw += d.toString("utf8");
    if (p.raw.length > 200_000) p.raw = p.raw.slice(-100_000);
    parseLoginOutput(p);
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  child.stdin?.on("error", () => {});
  child.on("error", (err) => {
    p.state = "failed";
    p.error = `Failed to start ${CLI_LOGIN_COMMAND[provider]}: ${err.message}`;
  });
  child.on("close", (code) => {
    p.exitCode = code;
    if (provider === "openai" && p.state === "waiting_for_user") {
      if (code === 0 && hasCredFiles(provider, home)) {
        p.state = "verifying";
      } else {
        p.state = "failed";
        const tail = stripAnsi(p.raw).trim().split("\n").slice(-3).join(" ").slice(0, 300);
        p.error = `codex login ended (exit ${code}) without signing in. ${tail}`;
      }
    }
  });

  // Wait for the sign-in URL (CLIs take a few seconds to boot).
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (p.state === "failed") break;
    if (p.authUrl && (provider !== "openai" || p.deviceCode)) break;
    if (p.child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!p.authUrl && p.state !== "failed") {
    p.state = "failed";
    p.error = `${CLI_LOGIN_COMMAND[provider]} did not print a sign-in link. Output: ${terminalText(p).slice(-400) || "(none)"}`;
    killLogin(p);
  }
  return viewOf(p);
}

/**
 * Sends the authorization code the user copied from the provider's sign-in page into the waiting
 * CLI, then waits for the CLI to finish the exchange.
 */
export async function submitCliLoginCode(
  workspaceId: string,
  provider: CliProvider,
  rawCode: string
): Promise<{ ok: true; oauthToken: string | null; home: string } | { ok: false; error: string }> {
  const p = getCliLogin(workspaceId, provider);
  if (!p) return { ok: false, error: "No sign-in is in progress. Click “Sign in” again." };
  if (!p.needsCode) return { ok: false, error: "This provider does not use an authorization code." };
  if (p.state === "failed") return { ok: false, error: p.error ?? "Sign-in failed. Start again." };
  if (p.child.exitCode !== null) return { ok: false, error: "The CLI sign-in process has ended. Start again." };

  const code = rawCode.trim().replace(/\s+/g, "");
  if (!/^[A-Za-z0-9#._~+/=%-]{8,1024}$/.test(code)) {
    return { ok: false, error: "That does not look like a valid authorization code. Copy the whole code from the sign-in page." };
  }

  const before = p.raw.length;
  p.child.stdin?.write(code);
  await new Promise((r) => setTimeout(r, 400));
  p.child.stdin?.write("\r");

  const deadline = Date.now() + CODE_RESULT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    parseLoginOutput(p);
    if (provider === "anthropic" && p.oauthToken) break;
    if (provider === "google" && hasCredFiles("google", p.home)) {
      // give gemini a moment to also write google_accounts.json
      await new Promise((r) => setTimeout(r, 1500));
      break;
    }
    const recent = stripAnsi(p.raw.slice(before));
    const failure = recent.match(/(OAuth error[^\n]*|Invalid code[^\n]*|invalid_grant[^\n]*|Failed to authenticate[^\n]*|Authentication failed[^\n]*|Login failed[^\n]*)/i);
    if (failure) {
      p.state = "failed";
      p.error = `Sign-in was rejected: ${redact(failure[1]).slice(0, 300)}`;
      break;
    }
    if (p.child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  const success = provider === "anthropic" ? Boolean(p.oauthToken) : hasCredFiles(provider, p.home);
  killLogin(p);
  logins().delete(loginKey(workspaceId, provider));
  if (!success) {
    return {
      ok: false,
      error:
        p.error ??
        `The CLI did not confirm the sign-in within ${CODE_RESULT_TIMEOUT_MS / 1000}s. Codes are single-use and expire quickly — click “Sign in” again and paste the new code right away.`,
    };
  }
  return { ok: true, oauthToken: p.oauthToken, home: p.home };
}

/** Builds the encrypted-at-rest session payload for a completed workspace sign-in. */
export function buildWorkspaceSessionMeta(
  provider: CliProvider,
  home: string,
  opts: { oauthToken?: string | null; account: CliAccountInfo; binaryHash: string }
): CliSessionSecretPayload {
  return {
    kind: "workspace",
    session_id: `cli-${provider}-${crypto.randomUUID()}`,
    account_email: opts.account.accountEmail ?? "",
    expires_at: provider === "anthropic" ? new Date(Date.now() + 365 * 86_400_000).toISOString() : "",
    cli_binary_hash: opts.binaryHash,
    provider,
    subscription_plan: opts.account.subscriptionPlan ?? undefined,
    oauth_token: opts.oauthToken ?? undefined,
    cred_files: provider === "anthropic" ? undefined : snapshotCredFiles(provider, home),
  };
}

export async function cliVersion(provider: CliProvider): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(CLI_BINARY[provider], ["--version"], {
      timeout: 8000,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: os.tmpdir(), NODE_ENV: "production" } as NodeJS.ProcessEnv,
    });
    return stdout.trim().split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}
