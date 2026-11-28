import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";

/**
 * Legacy GitHub App installation callback.
 *
 * Prompt Master connects GitHub through the OAuth App flow (/api/github/oauth/start)
 * or a Personal Access Token (POST /api/github/install). No GitHub App (APP_ID + private key)
 * is configured, so an installation_id alone cannot be exchanged for a real token. Instead of
 * storing a placeholder token, send the user back with a clear instruction.
 */
export async function GET(request: Request) {
  try {
    await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const url = new URL(request.url);
  const appBase = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || url.origin;
  const redirectUrl = new URL("/app/connectors", appBase);
  redirectUrl.searchParams.set("github", "error");
  redirectUrl.searchParams.set(
    "reason",
    "GitHub App installs are not supported. Use 'Connect GitHub' (OAuth) or a Personal Access Token."
  );
  return NextResponse.redirect(redirectUrl);
}
