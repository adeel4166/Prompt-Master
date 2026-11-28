import crypto from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";

const OAUTH_STATE_COOKIE = "pm_gh_oauth_state";

function signState(payload: string): string {
  const secret = process.env.AUTH_SECRET || "prompt-master-mysql-phase0-auth-secret";
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export async function GET(request: Request) {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const url = new URL(request.url);
  const target = url.searchParams.get("redirect") === "onboarding" ? "onboarding" : "connectors";
  const nonce = crypto.randomBytes(12).toString("hex");

  const payload = Buffer.from(
    JSON.stringify({
      workspaceId: session.workspaceId,
      target,
      nonce,
      exp: Math.floor(Date.now() / 1000) + 600,
    }),
    "utf8"
  ).toString("base64url");
  const signedState = signState(payload);

  const cookieStore = await cookies();
  cookieStore.set(OAUTH_STATE_COOKIE, signedState, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });

  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const appBase = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;
  const callbackUrl = `${appBase}/api/github/oauth/callback`;

  if (!clientId) {
    const dest = target === "onboarding" ? "/onboarding" : "/app/connectors";
    const errUrl = new URL(dest, appBase);
    errUrl.searchParams.set("error", "GITHUB_CLIENT_ID_NOT_CONFIGURED");
    return NextResponse.redirect(errUrl);
  }

  const ghAuthorize = new URL("https://github.com/login/oauth/authorize");
  ghAuthorize.searchParams.set("client_id", clientId);
  ghAuthorize.searchParams.set("redirect_uri", callbackUrl);
  ghAuthorize.searchParams.set("scope", "repo read:user read:org");
  ghAuthorize.searchParams.set("state", signedState);

  return NextResponse.redirect(ghAuthorize);
}
