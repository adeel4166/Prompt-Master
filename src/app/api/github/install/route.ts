import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { saveGitHubInstallation } from "@/lib/server/github";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const installSchema = z.object({
  org: z.string().min(1).max(120),
  installationId: z.string().min(1).max(64).optional(),
  installationToken: z.string().min(8).optional(),
  accessToken: z.string().min(8).optional(),
  repos: z
    .array(
      z.object({
        id: z.string(),
        fullName: z.string(),
        defaultBranch: z.string().default("main"),
        private: z.boolean().default(true),
      })
    )
    .optional(),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const active = await tenant.githubInstallations.getActive();
  return NextResponse.json({
    connected: Boolean(active),
    installation: active
      ? {
          id: active.id,
          installationId: active.installationId,
          org: active.org,
          accountType: active.accountType,
          status: active.status,
          connectedRepos: active.connectedRepos,
          updatedAt: active.updatedAt.toISOString(),
        }
      : null,
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = installSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid GitHub installation payload" }, { status: 400 });
    }

    const rawToken = (parsed.data.installationToken || parsed.data.accessToken || "").trim();
    if (!rawToken) {
      return NextResponse.json(
        { error: "A real GitHub Personal Access Token (ghp_... or github_pat_...) is required." },
        { status: 400 }
      );
    }

    // Live verification against GitHub REST API
    const ghUserRes = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${rawToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "PromptMaster-ControlPlane",
      },
    });
    if (!ghUserRes.ok) {
      return NextResponse.json(
        { error: "GitHub rejected this token (401 Unauthorized). Check your Personal Access Token." },
        { status: 401 }
      );
    }
    const ghUser = (await ghUserRes.json()) as { login?: string; id?: number };

    let liveRepos = parsed.data.repos;
    if (!liveRepos || liveRepos.length === 0) {
      const reposRes = await fetch("https://api.github.com/user/repos?sort=updated&per_page=10", {
        headers: {
          Authorization: `Bearer ${rawToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "PromptMaster-ControlPlane",
        },
      });
      if (reposRes.ok) {
        const repoJson = (await reposRes.json()) as {
          id: number;
          full_name: string;
          default_branch?: string;
          private?: boolean;
        }[];
        liveRepos = repoJson.map((r) => ({
          id: String(r.id),
          fullName: r.full_name,
          defaultBranch: r.default_branch || "main",
          private: Boolean(r.private),
        }));
      }
    }

    const saved = await saveGitHubInstallation(session.workspaceId, {
      installationId: parsed.data.installationId || `pat-${ghUser.id ?? Date.now()}`,
      org: parsed.data.org.trim() || ghUser.login || "github",
      installationToken: rawToken,
      connectedRepos: liveRepos,
      actor: session.name,
    });

    return NextResponse.json({
      ok: true,
      installation: {
        id: saved.id,
        installationId: saved.installationId,
        org: saved.org,
        accountType: saved.accountType,
        status: saved.status,
        connectedRepos: saved.connectedRepos,
        updatedAt: saved.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.githubInstallations.disconnectAll();
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "GITHUB_APP_DISCONNECTED",
    target: "github_installations",
  });
  return NextResponse.json({ ok: true });
}
