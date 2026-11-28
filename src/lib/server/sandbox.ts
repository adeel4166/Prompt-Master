import crypto from "crypto";
import { execFile } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import { buildAgentConnectorManifest } from "./connectors";
import { assertNotProtectedBranch, redactGitHubToken, requireLiveGitHubToken } from "./github";
import { evaluateToolCall, redactSecrets } from "./policy-engine";
import { getAgentEnabledSkills, loadSkillOnDemand } from "./skills";
import { getPlatformSettingsRow } from "./super-admin";
import { withWorkspaceScope } from "./tenant-db";
import type { SandboxRunStatus } from "@/lib/types";

const execFileAsync = promisify(execFile);

const SANDBOX_IMAGE = process.env.SANDBOX_DOCKER_IMAGE || "node:20-alpine";
const SANDBOX_CPU_CAP = process.env.SANDBOX_CPU_CAP || "1.0";
const SANDBOX_MEMORY_CAP = process.env.SANDBOX_MEMORY_CAP || "1024m";
const SANDBOX_NETWORK = process.env.SANDBOX_DOCKER_NETWORK || "none";
/** Network used ONLY for the dependency-install step (lifecycle scripts disabled). */
const SANDBOX_INSTALL_NETWORK = process.env.SANDBOX_INSTALL_NETWORK || "bridge";
const NPM_CACHE_VOL = process.env.SANDBOX_NPM_CACHE_VOLUME || "pm-npm-cache";
/** Explicit opt-in to run repo commands directly on the host when Docker is unavailable (dev only). */
const ALLOW_HOST_EXEC = process.env.SANDBOX_ALLOW_HOST_EXEC === "true";
const GIT_AUTHOR_NAME = process.env.SANDBOX_GIT_AUTHOR_NAME || "Prompt Master Agent";
const GIT_AUTHOR_EMAIL = process.env.SANDBOX_GIT_AUTHOR_EMAIL || "prompt-master-agent@users.noreply.github.com";
const MAX_BUFFER = 32 * 1024 * 1024;

export interface SandboxExecutionOptions {
  workspaceId: string;
  projectId: string;
  taskId: string;
  agentId: string;
  repoFullName: string;
  defaultBranch?: string;
  branchName?: string;
}

export interface SandboxCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  evidenceId: string;
  timedOut: boolean;
}

export interface SandboxFileEdit {
  path: string;
  action: "write" | "replace" | "delete";
  /** Full file content for action="write". */
  content?: string;
  /** Exact text to find for action="replace" (must occur exactly once). */
  search?: string;
  /** Replacement text for action="replace". */
  replace?: string;
}

export interface SandboxSession {
  runId: string;
  workspaceId: string;
  taskId: string;
  projectId: string;
  branchName: string;
  mode: "docker" | "local_fallback";
  containerId: string | null;
  workDir: string;
  evidenceIds: string[];
  setStatus: (status: SandboxRunStatus) => Promise<void>;
  /** Tracked files in the cloned repository (relative paths, `git ls-files`). */
  listFiles: () => Promise<string[]>;
  /** Reads a whole file (bounded by maxBytes). Returns null if the file does not exist. */
  readFile: (
    agentId: string,
    relativePath: string,
    maxBytes?: number
  ) => Promise<{ content: string; truncated: boolean; evidenceId: string } | null>;
  readFileRange: (
    agentId: string,
    relativePath: string,
    startLine: number,
    endLine: number
  ) => Promise<{ content: string; totalLines: number; evidenceId: string }>;
  /** Applies a validated file edit inside the repo (policy-gated as `patch_file`). */
  applyEdit: (agentId: string, edit: SandboxFileEdit) => Promise<{ updatedPath: string; evidenceId: string }>;
  execCommand: (
    agentId: string,
    command: string,
    opts?: { toolName?: string; timeoutMs?: number }
  ) => Promise<SandboxCommandResult>;
  /** Installs repo dependencies (lifecycle scripts disabled). Returns null when there is no package.json. */
  installDependencies: (agentId: string) => Promise<SandboxCommandResult | null>;
  loadSkill: (
    agentId: string,
    slug: string
  ) => Promise<{ slug: string; name: string; skillMarkdown: string; evidenceId: string }>;
  getGitDiff: () => Promise<string>;
  /** Discards all uncommitted changes to tracked/untracked (non-ignored) files. */
  resetChanges: () => Promise<void>;
  /** Commits all staged changes on the feature branch and pushes it to GitHub. */
  commitAndPush: (message: string) => Promise<{ commitSha: string; filesChanged: string[] }>;
}

async function isDockerDaemonAvailable(): Promise<boolean> {
  try {
    await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function computeDirectorySizeMb(dirPath: string): Promise<number> {
  let totalBytes = 0;
  async function walk(current: string) {
    try {
      const entries = await fs.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === ".git") continue;
          await walk(full);
        } else if (entry.isFile()) {
          const stat = await fs.stat(full);
          totalBytes += stat.size;
        }
      }
    } catch {
      // Ignore transient permission/removal errors during sizing
    }
  }
  await walk(dirPath);
  return Number((totalBytes / (1024 * 1024)).toFixed(2));
}

function resolveConfinedPath(rootDir: string, relativePath: string): string {
  const cleaned = relativePath.replace(/^[/\\]+/, "");
  const resolved = path.resolve(rootDir, cleaned);
  const normalizedRoot = path.resolve(rootDir);
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) {
    throw new Error(`Path traversal blocked outside sandbox root: "${relativePath}"`);
  }
  return resolved;
}

/** Ensures the real (symlink-resolved) location of a path, or its nearest existing ancestor, stays inside root. */
async function assertRealPathInside(rootDir: string, fullPath: string, relativePath: string): Promise<void> {
  const realRoot = await fs.realpath(rootDir);
  let probe = fullPath;
  for (;;) {
    try {
      const real = await fs.realpath(probe);
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
        throw new Error(`Path "${relativePath}" resolves outside the repository (symlink escape blocked).`);
      }
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      const parent = path.dirname(probe);
      if (parent === probe) return;
      probe = parent;
    }
  }
}

const BLOCKED_SEGMENTS = new Set([".git", "node_modules", ".agents"]);
const SECRET_FILE_PATTERNS: RegExp[] = [
  /^\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.(npmrc|netrc|pypirc|git-credentials)$/i,
  /^credentials(\.json)?$/i,
  /^secrets?\.(json|ya?ml|toml)$/i,
];
const ALLOWED_ENV_TEMPLATES = /^\.env\.(example|sample|template|dist)$/i;

/** Validates that an agent-proposed path is a safe, editable repo-relative path. Returns the normalized path. */
export function validateEditablePath(relativePath: string): string {
  const raw = String(relativePath ?? "").trim();
  if (!raw) throw new Error("Edit path is empty.");
  if (raw.includes("\0")) throw new Error(`Edit path contains a NUL byte: "${raw}"`);
  if (path.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) {
    throw new Error(`Edit path must be relative to the repository root: "${raw}"`);
  }
  const normalized = path.posix.normalize(raw.replace(/\\/g, "/"));
  if (normalized === "." || normalized.startsWith("../") || normalized === "..") {
    throw new Error(`Edit path escapes the repository: "${raw}"`);
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (BLOCKED_SEGMENTS.has(seg)) throw new Error(`Editing "${seg}" paths is not allowed: "${raw}"`);
  }
  const base = segments[segments.length - 1];
  if (!ALLOWED_ENV_TEMPLATES.test(base) && SECRET_FILE_PATTERNS.some((re) => re.test(base))) {
    throw new Error(`Editing secret/credential files is not allowed: "${raw}"`);
  }
  return normalized;
}

function gitAuthEnv(token: string): NodeJS.ProcessEnv {
  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: process.env.LANG,
    GIT_TERMINAL_PROMPT: "0",
    // Passed via env (not argv, not .git/config) so the token is never persisted in the repo or visible in `ps`.
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  } as unknown as NodeJS.ProcessEnv;
}

function gitPlainEnv(): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG, GIT_TERMINAL_PROMPT: "0" } as unknown as NodeJS.ProcessEnv;
}

function errText(err: unknown): string {
  const e = err as { stderr?: string; stdout?: string; message?: string };
  return String(e?.stderr || e?.stdout || e?.message || err).trim();
}

function containerUser(): string | null {
  if (typeof process.getuid !== "function" || typeof process.getgid !== "function") return null;
  return `${process.getuid()}:${process.getgid()}`;
}

function detectInstallCommand(files: Set<string>): string {
  if (files.has("pnpm-lock.yaml")) return "corepack enable >/dev/null 2>&1; pnpm install --frozen-lockfile --ignore-scripts";
  if (files.has("yarn.lock")) return "corepack enable >/dev/null 2>&1; yarn install --frozen-lockfile --ignore-scripts";
  if (files.has("package-lock.json") || files.has("npm-shrinkwrap.json")) return "npm ci --ignore-scripts --no-audit --no-fund";
  return "npm install --ignore-scripts --no-audit --no-fund";
}

/**
 * Runs a callback inside a strictly tenant-isolated ephemeral sandbox with guaranteed cleanup:
 * 1. Checks workspace storage quota before starting; rejects if over quota.
 * 2. Provisions an isolated Docker container (CPU/RAM caps, no network by default). If Docker is
 *    unavailable the run FAILS unless `SANDBOX_ALLOW_HOST_EXEC=true` is explicitly set.
 * 3. Shallow clones the real GitHub repo (`git clone --depth 1`) onto feature branch `agent/<task-id>`.
 *    If the clone fails, the run fails — there is no synthetic fallback repository.
 * 4. Exposes policy-gated read / edit / exec tools (`evaluateToolCall()`), plus commit-and-push.
 * 5. Always destroys container and temp directory in `finally`, recording `sandbox_runs` metrics.
 */
export async function runInEphemeralSandbox<T>(
  opts: SandboxExecutionOptions,
  runner: (session: SandboxSession) => Promise<T>
): Promise<{ result: T; runId: string; mode: "docker" | "local_fallback"; diskUsedMb: number }> {
  const tenant = withWorkspaceScope(opts.workspaceId);
  const branchName = opts.branchName || `agent/${opts.taskId}`;

  // Hard branch protection: never allow sandbox to operate on main/master
  assertNotProtectedBranch(branchName);
  if (!branchName.startsWith("agent/")) {
    throw new Error(`Sandbox branches must use the agent/<task-id> prefix (got "${branchName}").`);
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(opts.repoFullName)) {
    throw new Error(`Project repository "${opts.repoFullName}" is not a valid GitHub owner/repo name.`);
  }

  // 1. Platform Global Kill Switch & Workspace Storage Quota Check
  const [ws, platformSettings] = await Promise.all([tenant.workspace.get(), getPlatformSettingsRow()]);
  if (platformSettings.globalKillSwitch) {
    throw new Error("Platform-Wide Global Kill Switch is active. Sandbox executions are temporarily paused by Platform Super Admin.");
  }
  if (!ws) throw new Error("Workspace not found.");
  if (ws.companyPaused) {
    throw new Error("Workspace Emergency Off is active. Cannot provision sandbox.");
  }
  if (ws.storageUsedGb >= ws.storageQuotaGb) {
    await tenant.alerts.insert({
      agentId: opts.agentId,
      severity: "critical",
      category: "budget_limit",
      title: "Sandbox Rejected — Workspace Storage Quota Exceeded",
      description: `Storage used (${ws.storageUsedGb.toFixed(2)} GB) reached quota (${ws.storageQuotaGb} GB).`,
      resolved: false,
    });
    await tenant.auditLogs.insert({
      actor: "Ephemeral Sandbox Manager",
      action: "SANDBOX_REJECTED_OVER_QUOTA",
      target: opts.taskId,
      metadata: { storageUsedGb: ws.storageUsedGb, storageQuotaGb: ws.storageQuotaGb },
    });
    throw new Error(
      `Workspace storage quota exceeded (${ws.storageUsedGb.toFixed(2)} GB / ${ws.storageQuotaGb} GB). Free storage or upgrade plan before starting new sandboxes.`
    );
  }

  // GitHub credentials are mandatory: real tasks always operate on the real repository.
  const gh = await requireLiveGitHubToken(opts.workspaceId);
  const redact = (text: string) => redactSecrets(redactGitHubToken(text, gh.token));

  const dockerAvailable = await isDockerDaemonAvailable();
  if (!dockerAvailable && !ALLOW_HOST_EXEC) {
    throw new Error(
      "Docker daemon is not reachable, so no isolated sandbox can be provisioned. Start Docker (or set SANDBOX_ALLOW_HOST_EXEC=true for local development only)."
    );
  }
  const mode: "docker" | "local_fallback" = dockerAvailable ? "docker" : "local_fallback";

  const runId = `sbx-${crypto.randomBytes(5).toString("hex")}`;
  const baseDir = path.join(os.tmpdir(), "pm-sandboxes", opts.workspaceId);
  const workDir = path.join(baseDir, runId);
  await fs.mkdir(workDir, { recursive: true });

  await tenant.sandboxRuns.create({
    id: runId,
    taskId: opts.taskId,
    projectId: opts.projectId,
    agentId: opts.agentId,
    containerId: null,
    mode,
    status: "provisioning",
    branchName,
    diskUsedMb: 0,
    exitSummary: null,
    destroyedAt: null,
  });

  let containerId: string | null = null;
  let finalStatus: SandboxRunStatus = "completed";
  let exitSummary = "Sandbox completed successfully.";
  let diskUsedMb = 0;
  const evidenceIds: string[] = [];
  const user = containerUser();

  const setStatus = async (status: SandboxRunStatus) => {
    await tenant.sandboxRuns.update(runId, { status });
  };
  const newEvidence = (kind: string) => {
    const id = `EV-${kind}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    evidenceIds.push(id);
    return id;
  };
  const git = async (args: string[], withAuth = false, timeout = 30_000) =>
    execFileAsync("git", args, {
      cwd: workDir,
      timeout,
      maxBuffer: MAX_BUFFER,
      env: withAuth ? gitAuthEnv(gh.token) : gitPlainEnv(),
    });

  try {
    // 2. Provision Docker container (CPU/RAM caps, no network, dropped capabilities)
    if (mode === "docker") {
      const containerName = `pm-${runId}`;
      try {
        const { stdout } = await execFileAsync(
          "docker",
          [
            "run",
            "-d",
            "--name",
            containerName,
            "--cpus",
            SANDBOX_CPU_CAP,
            "--memory",
            SANDBOX_MEMORY_CAP,
            "--pids-limit",
            "512",
            "--network",
            SANDBOX_NETWORK,
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            ...(user ? ["--user", user] : []),
            "-e",
            "HOME=/tmp",
            "-e",
            "CI=true",
            "-v",
            `${workDir}:/workspace`,
            "-w",
            "/workspace",
            SANDBOX_IMAGE,
            "sleep",
            "3600",
          ],
          { timeout: 120_000 }
        );
        containerId = stdout.trim().slice(0, 64) || containerName;
        await tenant.sandboxRuns.update(runId, { containerId });
      } catch (err) {
        await execFileAsync("docker", ["rm", "-f", containerName], { timeout: 10_000 }).catch(() => {});
        throw new Error(`Failed to start sandbox container (${SANDBOX_IMAGE}): ${redact(errText(err)).slice(0, 400)}`);
      }
    } else {
      containerId = `host-${runId}`;
      await tenant.sandboxRuns.update(runId, { containerId });
    }

    // 3. Shallow clone of the REAL repository onto feature branch `agent/<task-id>`
    await setStatus("cloning");
    const baseBranch = opts.defaultBranch || "main";
    try {
      await git(
        ["clone", "--depth", "1", "--branch", baseBranch, `https://github.com/${opts.repoFullName}.git`, "."],
        true,
        180_000
      );
    } catch (err) {
      throw new Error(
        `Failed to clone ${opts.repoFullName} (branch ${baseBranch}) from GitHub: ${redact(errText(err)).slice(0, 400)}`
      );
    }
    await git(["checkout", "-q", "-b", branchName]);
    await git(["config", "user.name", GIT_AUTHOR_NAME]);
    await git(["config", "user.email", GIT_AUTHOR_EMAIL]);
    // Keep sandbox-only material (skills, connector manifest) and installed deps out of commits.
    await fs.appendFile(path.join(workDir, ".git", "info", "exclude"), "\n/.agents/\nnode_modules/\n", "utf8");

    // Materialize enabled workspace skills into `.agents/skills/<slug>/SKILL.md`
    const [enabledSkills, connectorManifest] = await Promise.all([
      getAgentEnabledSkills(opts.workspaceId, opts.agentId),
      buildAgentConnectorManifest(opts.workspaceId, opts.agentId),
    ]);
    for (const sk of enabledSkills) {
      const skillDir = path.join(workDir, ".agents", "skills", sk.slug);
      await fs.mkdir(skillDir, { recursive: true });
      await fs.writeFile(path.join(skillDir, "SKILL.md"), sk.skillMarkdown, "utf8");
    }

    // Zero-Secret Sandbox Bridge: write ONLY permitted connector tool manifest (never raw tokens/URIs)
    if (connectorManifest.connectors.length > 0) {
      const agentsDir = path.join(workDir, ".agents");
      await fs.mkdir(agentsDir, { recursive: true });
      await fs.writeFile(
        path.join(agentsDir, "connectors-manifest.json"),
        JSON.stringify(connectorManifest, null, 2),
        "utf8"
      );
    }

    await setStatus("running");

    const runShell = async (command: string, timeoutMs: number) => {
      let exitCode = 0;
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      try {
        if (mode === "docker" && containerId) {
          const out = await execFileAsync("docker", ["exec", containerId, "sh", "-lc", command], {
            timeout: timeoutMs,
            maxBuffer: MAX_BUFFER,
          });
          stdout = out.stdout;
          stderr = out.stderr;
        } else {
          const out = await execFileAsync("sh", ["-lc", command], {
            cwd: workDir,
            timeout: timeoutMs,
            maxBuffer: MAX_BUFFER,
            env: { PATH: process.env.PATH, HOME: process.env.HOME, CI: "true" } as unknown as NodeJS.ProcessEnv,
          });
          stdout = out.stdout;
          stderr = out.stderr;
        }
      } catch (err) {
        const e = err as { code?: number | string; killed?: boolean; signal?: string; stdout?: string; stderr?: string; message?: string };
        timedOut = Boolean(e.killed) || e.signal === "SIGTERM";
        exitCode = typeof e.code === "number" ? e.code : 1;
        stdout = e.stdout ?? "";
        stderr = (e.stderr || e.message || "Command execution failed.") + (timedOut ? `\n[timed out after ${Math.round(timeoutMs / 1000)}s]` : "");
      }
      // Keep the tail of output: failures are usually reported at the end.
      return {
        exitCode,
        timedOut,
        stdout: redact(stdout).slice(-6000),
        stderr: redact(stderr).slice(-4000),
      };
    };

    // 4. Policy-gated Sandbox Tools
    const session: SandboxSession = {
      runId,
      workspaceId: opts.workspaceId,
      taskId: opts.taskId,
      projectId: opts.projectId,
      branchName,
      mode,
      containerId,
      workDir,
      evidenceIds,
      setStatus,

      async listFiles() {
        const { stdout } = await git(["ls-files", "-z"]);
        return stdout.split("\0").filter(Boolean).slice(0, 20_000);
      },

      async readFile(agentId, relativePath, maxBytes = 40_000) {
        const evalRes = await evaluateToolCall(opts.workspaceId, agentId, "read_file", { path: relativePath }, 0);
        if (evalRes.decision !== "allow") {
          throw new Error(`Policy Engine blocked read_file (${evalRes.reasonCode}): ${evalRes.message}`);
        }
        const fullPath = resolveConfinedPath(workDir, relativePath);
        await assertRealPathInside(workDir, fullPath, relativePath);
        let buf: Buffer;
        try {
          buf = await fs.readFile(fullPath);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw err;
        }
        const truncated = buf.length > maxBytes;
        const content = redactSecrets(buf.subarray(0, maxBytes).toString("utf8"));
        return { content, truncated, evidenceId: newEvidence("READ") };
      },

      async readFileRange(agentId, relativePath, startLine, endLine) {
        const evalRes = await evaluateToolCall(
          opts.workspaceId,
          agentId,
          "read_file",
          { path: relativePath, startLine, endLine },
          0
        );
        if (evalRes.decision !== "allow") {
          throw new Error(`Policy Engine blocked read_file (${evalRes.reasonCode}): ${evalRes.message}`);
        }
        const fullPath = resolveConfinedPath(workDir, relativePath);
        await assertRealPathInside(workDir, fullPath, relativePath);
        const raw = await fs.readFile(fullPath, "utf8");
        const lines = raw.split(/\r?\n/);
        const from = Math.max(1, startLine);
        const to = Math.min(lines.length, Math.max(from, endLine));
        const slice = lines
          .slice(from - 1, to)
          .map((l, i) => `${from + i}: ${l}`)
          .join("\n");
        return { content: redactSecrets(slice), totalLines: lines.length, evidenceId: newEvidence("READ") };
      },

      async applyEdit(agentId, edit) {
        const relPath = validateEditablePath(edit.path);
        const bytes = (edit.content ?? edit.replace ?? "").length;
        const evalRes = await evaluateToolCall(
          opts.workspaceId,
          agentId,
          "patch_file",
          { path: relPath, action: edit.action, bytes },
          0
        );
        if (evalRes.decision !== "allow") {
          throw new Error(`Policy Engine blocked patch_file (${evalRes.reasonCode}): ${evalRes.message}`);
        }
        const fullPath = resolveConfinedPath(workDir, relPath);
        await assertRealPathInside(workDir, fullPath, relPath);

        const lst = await fs.lstat(fullPath).catch(() => null);
        if (lst?.isSymbolicLink()) throw new Error(`Refusing to edit symlink "${relPath}".`);
        if (lst?.isDirectory()) throw new Error(`"${relPath}" is a directory, not a file.`);

        if (edit.action === "delete") {
          if (!lst) throw new Error(`Cannot delete "${relPath}": file does not exist.`);
          await fs.rm(fullPath);
        } else if (edit.action === "write") {
          if (typeof edit.content !== "string") throw new Error(`Edit for "${relPath}" is missing "content".`);
          await fs.mkdir(path.dirname(fullPath), { recursive: true });
          await fs.writeFile(fullPath, edit.content, "utf8");
        } else if (edit.action === "replace") {
          if (!lst) throw new Error(`Cannot apply replace to "${relPath}": file does not exist.`);
          if (typeof edit.search !== "string" || !edit.search) throw new Error(`Replace edit for "${relPath}" is missing "search".`);
          if (typeof edit.replace !== "string") throw new Error(`Replace edit for "${relPath}" is missing "replace".`);
          const current = await fs.readFile(fullPath, "utf8");
          const first = current.indexOf(edit.search);
          if (first === -1) throw new Error(`Search text not found in "${relPath}"; edit not applied.`);
          if (current.indexOf(edit.search, first + 1) !== -1) {
            throw new Error(`Search text occurs more than once in "${relPath}"; provide a unique search block.`);
          }
          await fs.writeFile(
            fullPath,
            current.slice(0, first) + edit.replace + current.slice(first + edit.search.length),
            "utf8"
          );
        } else {
          throw new Error(`Unknown edit action "${String((edit as { action?: unknown }).action)}" for "${relPath}".`);
        }

        return { updatedPath: relPath, evidenceId: newEvidence("PATCH") };
      },

      async execCommand(agentId, command, cmdOpts) {
        const toolName = cmdOpts?.toolName ?? "exec_command";
        const evalRes = await evaluateToolCall(opts.workspaceId, agentId, toolName, { command }, 0);
        if (evalRes.decision !== "allow") {
          throw new Error(`Policy Engine blocked ${toolName} (${evalRes.reasonCode}): ${evalRes.message}`);
        }
        if (/git\s+push\b/i.test(command)) {
          throw new Error("Blocked shell command attempting git push; pushes are performed only by the sandbox manager.");
        }
        const res = await runShell(command, cmdOpts?.timeoutMs ?? 300_000);
        return { ...res, evidenceId: newEvidence("CMD") };
      },

      async installDependencies(agentId) {
        const files = new Set(await session.listFiles());
        if (!files.has("package.json")) return null;
        const command = detectInstallCommand(files);
        const evalRes = await evaluateToolCall(opts.workspaceId, agentId, "run_tests", { command }, 0);
        if (evalRes.decision !== "allow") {
          throw new Error(`Policy Engine blocked dependency install (${evalRes.reasonCode}): ${evalRes.message}`);
        }
        const timeoutMs = 600_000;
        if (mode !== "docker") {
          const res = await runShell(command, timeoutMs);
          return { ...res, evidenceId: newEvidence("CMD") };
        }
        // Install in a short-lived sibling container that has network access; the QA container itself stays offline.
        let exitCode = 0;
        let stdout = "";
        let stderr = "";
        let timedOut = false;
        try {
          const out = await execFileAsync(
            "docker",
            [
              "run",
              "--rm",
              "--network",
              SANDBOX_INSTALL_NETWORK,
              "--cpus",
              SANDBOX_CPU_CAP,
              "--memory",
              SANDBOX_MEMORY_CAP,
              "--cap-drop",
              "ALL",
              "--security-opt",
              "no-new-privileges",
              ...(user ? ["--user", user] : []),
              "-e",
              "HOME=/tmp",
              "-e",
              "npm_config_cache=/npm-cache",
              "-v",
              `${NPM_CACHE_VOL}:/npm-cache`,
              "-v",
              `${workDir}:/workspace`,
              "-w",
              "/workspace",
              SANDBOX_IMAGE,
              "sh",
              "-lc",
              command,
            ],
            { timeout: timeoutMs, maxBuffer: MAX_BUFFER }
          );
          stdout = out.stdout;
          stderr = out.stderr;
        } catch (err) {
          const e = err as { code?: number | string; killed?: boolean; stdout?: string; stderr?: string; message?: string };
          timedOut = Boolean(e.killed);
          exitCode = typeof e.code === "number" ? e.code : 1;
          stdout = e.stdout ?? "";
          stderr = e.stderr || e.message || "Dependency install failed.";
        }
        return {
          exitCode,
          timedOut,
          stdout: redact(stdout).slice(-4000),
          stderr: redact(stderr).slice(-4000),
          evidenceId: newEvidence("CMD"),
        };
      },

      async loadSkill(agentId, slug) {
        const loaded = await loadSkillOnDemand(opts.workspaceId, agentId, slug);
        return { ...loaded, evidenceId: newEvidence("SKILL") };
      },

      async getGitDiff() {
        await git(["add", "-A"]);
        const { stdout: stat } = await git(["diff", "--cached", "--stat"]);
        const { stdout: full } = await git(["diff", "--cached"]);
        return redact(`${stat}\n${full}`);
      },

      async resetChanges() {
        await git(["reset", "-q", "--hard", "HEAD"]);
        await git(["clean", "-q", "-fd"]);
      },

      async commitAndPush(message) {
        assertNotProtectedBranch(branchName);
        await git(["add", "-A"]);
        const { stdout: names } = await git(["diff", "--cached", "--name-only"]);
        const filesChanged = names.split("\n").map((s) => s.trim()).filter(Boolean);
        if (filesChanged.length === 0) {
          throw new Error("No file changes to commit — the Developer Agent's edits produced an empty diff.");
        }
        await git(["commit", "-q", "-m", message]);
        const { stdout: sha } = await git(["rev-parse", "HEAD"]);
        try {
          // The agent/<task-id> branch is owned by the pipeline; a re-run replaces the previous attempt.
          await git(["push", "--force", "origin", `HEAD:refs/heads/${branchName}`], true, 180_000);
        } catch (err) {
          throw new Error(
            `Failed to push ${branchName} to ${opts.repoFullName}: ${redact(errText(err)).slice(0, 400)}`
          );
        }
        newEvidence("PUSH");
        return { commitSha: sha.trim(), filesChanged };
      },
    };

    const result = await runner(session);
    diskUsedMb = await computeDirectorySizeMb(workDir);
    return { result, runId, mode, diskUsedMb };
  } catch (err) {
    finalStatus = "failed";
    exitSummary = redact((err as Error).message).slice(0, 500);
    // Re-throw with token-redacted message so it is safe to store in task status / alerts.
    const safe = new Error(redact((err as Error).message));
    safe.name = (err as Error).name;
    throw safe;
  } finally {
    // 5. Guaranteed Teardown & Metrics Recording
    try {
      await setStatus("cleaning_up");
      diskUsedMb = await computeDirectorySizeMb(workDir);

      if (mode === "docker" && containerId) {
        await execFileAsync("docker", ["rm", "-f", containerId], { timeout: 20_000 }).catch(() => {});
      }

      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});

      await tenant.sandboxRuns.update(runId, {
        status: finalStatus,
        diskUsedMb,
        exitSummary,
        destroyedAt: new Date(),
      });

      await tenant.auditLogs.insert({
        actor: "Ephemeral Sandbox Manager",
        action: finalStatus === "completed" ? "SANDBOX_COMPLETED_DESTROYED" : "SANDBOX_FAILED_DESTROYED",
        target: `${runId} (${opts.taskId})`,
        metadata: {
          mode,
          branchName,
          diskUsedMb,
          evidenceCount: evidenceIds.length,
        },
      });
    } catch {
      // Never mask original error during finally cleanup
    }
  }
}
