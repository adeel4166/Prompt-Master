import crypto from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { saveGitHubInstallation } from "@/lib/server/github";
import type { ConnectedRepoJson } from "@/lib/server/schema";
import { errorResponse } from "@/lib/server/http-errors";

const OAUTH_STATE_COOKIE = "pm_gh_oauth_state";

function verifySignedState(raw: string | null | undefined): {
  workspaceId: string;
  target: "onboarding" | "connectors";
  nonce: string;
  exp: number;
} | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const secret = process.env.AUTH_SECRET || "prompt-master-mysql-phase0-auth-secret";
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      workspaceId: string;
      target: "onboarding" | "connectors";
      nonce: string;
      exp: number;
    };
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const stateParam = url.searchParams.get("state");

    const cookieStore = await cookies();
    const cookieState = cookieStore.get(OAUTH_STATE_COOKIE)?.value;
    cookieStore.delete(OAUTH_STATE_COOKIE);

    const parsedState = verifySignedState(stateParam);
    if (!code || !parsedState || !cookieState || cookieState !== stateParam || parsedState.workspaceId !== session.workspaceId) {
      return NextResponse.json({ error: "Invalid or expired GitHub OAuth CSRF state." }, { status: 400 });
    }

    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      return NextResponse.json({ error: "GitHub OAuth App is not configured in .env." }, { status: 500 });
    }

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });
    const tokenData = (await tokenRes.json()) as { access_token?: string; error_description?: string };
    if (!tokenData.access_token) {
      return NextResponse.json({ error: tokenData.error_description || "GitHub OAuth token exchange failed" }, { status: 400 });
    }
    const accessToken = tokenData.access_token;
    let orgLogin = "";
    let githubUserId = "";
    let repos: ConnectedRepoJson[] = [];

    const ghHeaders = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "PromptMaster-ControlPlane",
    };
    const [userRes, reposRes] = await Promise.all([
      fetch("https://api.github.com/user", { headers: ghHeaders }),
      fetch("https://api.github.com/user/repos?sort=updated&per_page=100", { headers: ghHeaders }),
    ]);
    if (!userRes.ok) {
      return NextResponse.json({ error: `GitHub rejected the OAuth token (HTTP ${userRes.status}).` }, { status: 502 });
    }
    {
      const u = (await userRes.json()) as { login?: string; id?: number };
      orgLogin = u.login ?? "";
      githubUserId = u.id ? String(u.id) : "";
    }
    if (!orgLogin) {
      return NextResponse.json({ error: "GitHub did not return the account login." }, { status: 502 });
    }
    if (!reposRes.ok) {
      return NextResponse.json({ error: `Could not list GitHub repositories (HTTP ${reposRes.status}).` }, { status: 502 });
    }
    {
      const list = (await reposRes.json()) as { id: number; full_name: string; default_branch?: string; private?: boolean }[];
      repos = list.map((r) => ({
        id: String(r.id),
        fullName: r.full_name,
        defaultBranch: r.default_branch ?? "main",
        private: Boolean(r.private),
      }));
    }

    await saveGitHubInstallation(session.workspaceId, {
      installationId: `oauth-user-${githubUserId || orgLogin}`,
      org: orgLogin,
      accountType: "User",
      installationToken: accessToken,
      connectedRepos: repos,
      actor: session.name,
    });

    const appBase = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;
    const dest =
      parsedState.target === "onboarding"
        ? new URL("/onboarding?step=3&github=connected", appBase)
        : new URL("/app/connectors?github=connected", appBase);
    return NextResponse.redirect(dest);
  } catch (err) {
    return errorResponse(err);
  }
}
