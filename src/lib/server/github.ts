import crypto from "crypto";
import { decryptSecret, encryptSecret } from "./crypto";
import { notifyApprovalCreated } from "./discord-notifier";
import { withWorkspaceScope } from "./tenant-db";
import type { ApprovalRisk } from "@/lib/types";
import type { ConnectedRepoJson } from "./schema";

const PROTECTED_BRANCH_EXACT = new Set(["main", "master", "production", "prod"]);

/**
 * HARD BRANCH PROTECTION GUARD
 * Blocks any direct push, commit, or force-push to main/master/production/release/*.
 * All agent code changes MUST target a feature branch (`agent/<task-id>`) and open a Pull Request.
 */
export function assertNotProtectedBranch(branchName: string): void {
  const normalized = branchName.trim().toLowerCase().replace(/^refs\/heads\//, "");
  if (
    !normalized ||
    PROTECTED_BRANCH_EXACT.has(normalized) ||
    normalized.startsWith("release/") ||
    normalized.startsWith("hotfix/prod")
  ) {
    throw new Error(
      `Direct push or commit to protected branch "${branchName}" is strictly blocked. Use a feature branch (agent/<task-id>) and open a Pull Request.`
    );
  }
}

/**
 * Basic format check only — real validity is decided by the GitHub API (401/403 is surfaced as an error).
 * Accepts the documented GitHub token prefixes; never special-cases "dev"/"seeded" tokens as working.
 */
export function isLiveGitHubToken(token: string): boolean {
  const t = token.trim();
  return t.length >= 20 && !/\s/.test(t) && /^(ghs_|ghp_|gho_|ghu_|github_pat_)/.test(t);
}

/** Removes a specific token (and any GitHub-token-shaped strings) from text before it is logged or stored. */
export function redactGitHubToken(text: string, token?: string | null): string {
  let out = text;
  if (token) {
    out = out.split(token).join("[REDACTED_TOKEN]");
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    out = out.split(basic).join("[REDACTED_TOKEN]");
  }
  return out
    .replace(/\b(ghs|ghp|gho|ghu)_[A-Za-z0-9]{16,}\b/g, "[REDACTED_TOKEN]")
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_TOKEN]")
    .replace(/x-access-token:[^@\s]+@/g, "x-access-token:[REDACTED_TOKEN]@");
}

export class GitHubApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
  }
}

async function githubFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      "User-Agent": "PromptMaster-ControlPlane",
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new GitHubApiError(
      res.status,
      `GitHub API ${res.status} on ${init.method ?? "GET"} ${path}: ${redactGitHubToken(text, token).slice(0, 300)}`
    );
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

type GitHubRepoApi = {
  id: number;
  full_name: string;
  default_branch?: string;
  private?: boolean;
};

function mapRepos(list: GitHubRepoApi[]): ConnectedRepoJson[] {
  return list.map((r) => ({
    id: String(r.id),
    fullName: r.full_name,
    defaultBranch: r.default_branch ?? "main",
    private: Boolean(r.private),
  }));
}

/**
 * Lists repositories the token can access: GitHub App installation tokens use
 * `/installation/repositories`; user/PAT tokens fall back to `/user/repos`. Throws on failure.
 */
async function listAccessibleRepos(token: string): Promise<ConnectedRepoJson[]> {
  try {
    const data = await githubFetch<{ repositories?: GitHubRepoApi[] }>(
      token,
      "/installation/repositories?per_page=100"
    );
    return mapRepos(data.repositories ?? []);
  } catch (err) {
    if (!(err instanceof GitHubApiError) || ![401, 403, 404].includes(err.status)) throw err;
    const list = await githubFetch<GitHubRepoApi[]>(
      token,
      "/user/repos?per_page=100&affiliation=owner,collaborator,organization_member"
    );
    return mapRepos(list);
  }
}

export interface SaveGitHubInstallationInput {
  installationId: string;
  org: string;
  accountType?: string;
  installationToken: string;
  tokenExpiresAt?: Date | null;
  connectedRepos?: ConnectedRepoJson[];
  actor: string;
}

/**
 * Encrypts the fine-grained GitHub App installation token with AES-256-GCM bound to workspaceId AAD
 * and persists the installation record in MySQL via withWorkspaceScope.
 */
export async function saveGitHubInstallation(
  workspaceId: string,
  input: SaveGitHubInstallationInput
) {
  const tenant = withWorkspaceScope(workspaceId);
  const encryptedToken = encryptSecret(input.installationToken, workspaceId);

  if (!isLiveGitHubToken(input.installationToken)) {
    throw new Error(
      "GitHub token is missing or not in a recognised GitHub token format (ghs_/ghp_/gho_/ghu_/github_pat_). Connect GitHub with a real installation or access token."
    );
  }

  let repos: ConnectedRepoJson[] = input.connectedRepos ?? [];
  if (repos.length === 0) {
    // Verifies the token against GitHub and records the repositories it can really access.
    repos = await listAccessibleRepos(input.installationToken);
  }

  const saved = await tenant.githubInstallations.upsert({
    installationId: input.installationId,
    org: input.org,
    accountType: input.accountType ?? "Organization",
    encryptedToken,
    tokenExpiresAt: input.tokenExpiresAt ?? null,
    connectedRepos: repos,
    permissionsJson: null,
    status: "active",
  });

  await tenant.workspace.update({ githubOrg: input.org });
  await tenant.auditLogs.insert({
    actor: input.actor,
    action: "GITHUB_APP_INSTALLED",
    target: `${input.org} (installation ${input.installationId})`,
    metadata: { repoCount: repos.length },
  });

  return saved;
}

export async function getDecryptedInstallationToken(workspaceId: string): Promise<{
  token: string;
  org: string;
  installationId: string;
  repos: ConnectedRepoJson[];
  tokenExpiresAt: Date | null;
} | null> {
  const tenant = withWorkspaceScope(workspaceId);
  const inst = await tenant.githubInstallations.getActive();
  if (!inst) return null;
  const token = decryptSecret(inst.encryptedToken, workspaceId);
  return {
    token,
    org: inst.org,
    installationId: inst.installationId,
    repos: inst.connectedRepos,
    tokenExpiresAt: inst.tokenExpiresAt,
  };
}

/**
 * Returns a usable GitHub token for write operations or throws a clear, user-facing error.
 */
export async function requireLiveGitHubToken(workspaceId: string): Promise<{
  token: string;
  org: string;
  installationId: string;
}> {
  const creds = await getDecryptedInstallationToken(workspaceId);
  if (!creds) {
    throw new Error("GitHub is not connected for this workspace. Connect the GitHub App in Connectors before running tasks.");
  }
  if (!isLiveGitHubToken(creds.token)) {
    throw new Error(
      "The stored GitHub token is not a real GitHub token (unrecognised format). Reconnect GitHub in Connectors."
    );
  }
  if (creds.tokenExpiresAt && creds.tokenExpiresAt.getTime() <= Date.now()) {
    throw new Error(
      `The stored GitHub installation token expired at ${creds.tokenExpiresAt.toISOString()}. Reconnect GitHub in Connectors to refresh it.`
    );
  }
  return { token: creds.token, org: creds.org, installationId: creds.installationId };
}

export async function listWorkspaceRepos(workspaceId: string): Promise<{
  connected: boolean;
  org: string | null;
  installationId: string | null;
  repos: ConnectedRepoJson[];
  live: boolean;
  error?: string;
}> {
  const creds = await getDecryptedInstallationToken(workspaceId);
  if (!creds) {
    return { connected: false, org: null, installationId: null, repos: [], live: false };
  }

  if (!isLiveGitHubToken(creds.token)) {
    return {
      connected: true,
      org: creds.org,
      installationId: creds.installationId,
      repos: creds.repos,
      live: false,
      error: "Stored GitHub token is not a recognised GitHub token; showing last saved repository list.",
    };
  }

  try {
    const liveRepos = await listAccessibleRepos(creds.token);
    return {
      connected: true,
      org: creds.org,
      installationId: creds.installationId,
      repos: liveRepos,
      live: true,
    };
  } catch (err) {
    // Surface the failure explicitly; the persisted list is returned but flagged as not live.
    return {
      connected: true,
      org: creds.org,
      installationId: creds.installationId,
      repos: creds.repos,
      live: false,
      error: `Could not refresh repositories from GitHub: ${(err as Error).message}`,
    };
  }
}

export interface OpenPrForTaskInput {
  workspaceId: string;
  projectId: string;
  taskId: string;
  agentId: string;
  departmentId: string;
  repoFullName: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
  risk: ApprovalRisk;
  evidenceIds: string[];
  diffSummary: string;
  actor: string;
  /** Human-readable, factual summary of what the QA gate actually ran (shown on the approval card). */
  qualitySummary?: string;
  /** Real model spend for the run that produced this PR, if known. */
  costUsd?: number;
}

export interface OpenPrForTaskResult {
  prNumber: number;
  prUrl: string;
  approvalId: string;
  /** Always true — a PR is only reported after GitHub confirms it exists. */
  liveGitHubPr: boolean;
  reusedExistingPr: boolean;
}

/**
 * Opens a real GitHub Pull Request from a non-protected branch (`agent/<task-id>`) and, only once
 * GitHub has confirmed the PR exists, creates a Yellow/Red approval card in `approval_requests`.
 * Throws a clear error if GitHub is not connected or the PR cannot be created. Never merges directly.
 */
export async function openPullRequestAndApproval(
  input: OpenPrForTaskInput
): Promise<OpenPrForTaskResult> {
  assertNotProtectedBranch(input.headBranch);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.repoFullName)) {
    throw new Error(`Invalid repository name "${input.repoFullName}" (expected owner/repo).`);
  }

  const tenant = withWorkspaceScope(input.workspaceId);
  const { token } = await requireLiveGitHubToken(input.workspaceId);
  const baseBranch = input.baseBranch || "main";
  const owner = input.repoFullName.split("/")[0];

  let prNumber: number;
  let prUrl: string;
  let reusedExistingPr = false;
  try {
    const pr = await githubFetch<{ number: number; html_url: string }>(
      token,
      `/repos/${input.repoFullName}/pulls`,
      {
        method: "POST",
        body: JSON.stringify({
          title: input.title,
          head: input.headBranch,
          base: baseBranch,
          body: input.body,
          draft: false,
        }),
      }
    );
    prNumber = pr.number;
    prUrl = pr.html_url;
  } catch (err) {
    // A PR for this branch may already exist (e.g. a re-run of the same task) — reuse it.
    if (err instanceof GitHubApiError && err.status === 422 && /already exists/i.test(err.message)) {
      const existing = await githubFetch<{ number: number; html_url: string }[]>(
        token,
        `/repos/${input.repoFullName}/pulls?state=open&head=${encodeURIComponent(`${owner}:${input.headBranch}`)}`
      );
      if (!existing[0]) {
        throw new Error(`GitHub reported an existing PR for ${input.headBranch} but it could not be found: ${err.message}`);
      }
      prNumber = existing[0].number;
      prUrl = existing[0].html_url;
      reusedExistingPr = true;
      await githubFetch(token, `/repos/${input.repoFullName}/pulls/${prNumber}`, {
        method: "PATCH",
        body: JSON.stringify({ title: input.title, body: input.body }),
      }).catch(() => {});
    } else {
      throw new Error(
        `Failed to open GitHub pull request ${input.headBranch} -> ${baseBranch} on ${input.repoFullName}: ${(err as Error).message}`
      );
    }
  }

  const approvalRisk: ApprovalRisk = input.risk === "green" ? "yellow" : input.risk;
  const approvalId = `APR-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

  await tenant.approvals.create({
    id: approvalId,
    agentId: input.agentId,
    departmentId: input.departmentId,
    title: `Merge PR #${prNumber}: ${input.title}`,
    risk: approvalRisk,
    status: "pending",
    payload: {
      what: `Merge feature branch ${input.headBranch} into ${baseBranch} on ${input.repoFullName}.`,
      why: input.diffSummary,
      benefit: input.qualitySummary ?? "No automated QA summary was provided for this PR — review the diff on GitHub.",
      riskDetail:
        approvalRisk === "red"
          ? "High-impact change touching sensitive paths (auth, billing, security, or schema). Requires owner 2FA verification before GitHub merge."
          : "Scoped feature PR. Requires owner review before merge.",
      cost: typeof input.costUsd === "number" ? `$${input.costUsd.toFixed(4)} model usage` : "Not tracked",
    },
    source: {
      system: "GitHub PR",
      reference: `${input.repoFullName}#${prNumber}`,
      href: prUrl,
      repoFullName: input.repoFullName,
      prNumber,
      taskId: input.taskId,
      branchName: input.headBranch,
      evidence: input.evidenceIds,
      channel: "Dashboard",
    },
    twoFactorVerified: false,
    expiresAt: new Date(Date.now() + 72 * 3_600_000),
  });

  await tenant.projectTasks.update(input.taskId, {
    kanbanStage: "in_review",
    branchName: input.headBranch,
    prNumber,
    prUrl,
    evidenceIds: input.evidenceIds,
  });

  await tenant.auditLogs.insert({
    actor: input.actor,
    action: "GITHUB_PR_OPENED_APPROVAL_CREATED",
    target: `${input.repoFullName}#${prNumber}`,
    metadata: {
      taskId: input.taskId,
      branch: input.headBranch,
      approvalId,
      risk: approvalRisk,
      reusedExistingPr,
      evidenceCount: input.evidenceIds.length,
    },
  });

  await notifyApprovalCreated({
    workspaceId: input.workspaceId,
    approvalId,
    title: `Merge PR #${prNumber}: ${input.title}`,
    risk: approvalRisk,
    what: `Merge feature branch ${input.headBranch} into ${baseBranch} on ${input.repoFullName}.`,
    why: input.diffSummary,
    prUrl,
    evidenceCount: input.evidenceIds.length,
  }).catch(() => {});

  return { prNumber, prUrl, approvalId, liveGitHubPr: true, reusedExistingPr };
}

/**
 * Merges an already owner-approved Pull Request via GitHub REST API (squash merge).
 * Called ONLY from `POST /api/approvals/[id]` after verifying session + 2FA on Red items.
 * Throws if GitHub is not connected or refuses the merge — never reports a fabricated merge/sha.
 */
export async function mergeApprovedPullRequest(input: {
  workspaceId: string;
  repoFullName: string;
  prNumber: number;
  commitTitle: string;
  actor: string;
}): Promise<{ merged: boolean; sha: string; liveGitHubMerge: boolean }> {
  const { token } = await requireLiveGitHubToken(input.workspaceId);
  const tenant = withWorkspaceScope(input.workspaceId);

  let res: { merged: boolean; sha: string; message?: string };
  try {
    res = await githubFetch<{ merged: boolean; sha: string; message?: string }>(
      token,
      `/repos/${input.repoFullName}/pulls/${input.prNumber}/merge`,
      {
        method: "PUT",
        body: JSON.stringify({
          commit_title: input.commitTitle,
          merge_method: "squash",
        }),
      }
    );
  } catch (err) {
    await tenant.auditLogs
      .insert({
        actor: input.actor,
        action: "GITHUB_PR_MERGE_FAILED",
        target: `${input.repoFullName}#${input.prNumber}`,
        metadata: { error: (err as Error).message.slice(0, 400) },
      })
      .catch(() => {});
    throw new Error(`GitHub refused to merge ${input.repoFullName}#${input.prNumber}: ${(err as Error).message}`);
  }

  if (!res.merged) {
    throw new Error(`GitHub did not merge ${input.repoFullName}#${input.prNumber}: ${res.message ?? "unknown reason"}`);
  }

  await tenant.auditLogs.insert({
    actor: input.actor,
    action: "GITHUB_PR_MERGED",
    target: `${input.repoFullName}#${input.prNumber}`,
    metadata: { sha: res.sha },
  });

  return { merged: true, sha: res.sha, liveGitHubMerge: true };
}
