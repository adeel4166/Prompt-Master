import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { saveGitHubInstallation } from "@/lib/server/github";

/**
 * GitHub App Installation Callback (`GET /api/github/callback`)
 * Handles redirect from GitHub App installation flow (?installation_id=...&setup_action=install&org=...).
 */
export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const url = new URL(request.url);
    const installationId = url.searchParams.get("installation_id") || `inst-${Date.now()}`;
    const org = url.searchParams.get("org") || url.searchParams.get("account") || "novacraft-studio";
    const setupAction = url.searchParams.get("setup_action") || "install";

    // In production with GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY, exchange JWT for installation token here.
    // Otherwise use configured GITHUB_INSTALLATION_TOKEN or dev fine-grained token.
    const token =
      process.env.GITHUB_INSTALLATION_TOKEN || `ghs_dev_callback_${installationId}`;

    await saveGitHubInstallation(session.workspaceId, {
      installationId,
      org,
      installationToken: token,
      actor: session.name,
    });

    const appBase = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;
    const redirectUrl = new URL("/app/connectors", appBase);
    redirectUrl.searchParams.set("github", setupAction);
    return NextResponse.redirect(redirectUrl);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
