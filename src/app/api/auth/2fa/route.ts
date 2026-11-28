import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  generateTotpSetup,
  getUserTotpSecret,
  issueSessionCookie,
  requireSession,
  revokeCurrentSession,
  saveUserTotpSecret,
  verifyTotpToken,
} from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

const verify2faSchema = z.object({
  code: z.string().min(6).max(8),
  setupSecret: z.string().min(16).optional(),
  enable: z.boolean().optional(),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession({ allowPending2fa: true });
  } catch (e) {
    return errorResponse(e);
  }
  const existing = await getUserTotpSecret(session.userId, session.workspaceId);
  const setup = generateTotpSetup(session.email);

  return NextResponse.json({
    totpEnabled: session.totpEnabled,
    twoFactorVerified: session.twoFactorVerified,
    setup: existing ? null : setup,
  });
}

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/2fa:${clientIp(request)}`, 8, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const session = await requireSession({ allowPending2fa: true });
    const body = await request.json();
    const parsed = verify2faSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Enter a valid 6-digit authenticator code." }, { status: 400 });
    }

    // Once 2FA is enrolled, codes are only ever checked against the stored secret;
    // a client-supplied setupSecret is accepted only for first-time enrollment.
    const storedSecret = await getUserTotpSecret(session.userId, session.workspaceId);
    const enrolling = !storedSecret && Boolean(parsed.data.setupSecret);
    const secretToCheck = storedSecret ?? parsed.data.setupSecret ?? null;
    if (!secretToCheck) {
      return NextResponse.json({ error: "Two-factor authentication is not set up yet." }, { status: 400 });
    }

    const valid = verifyTotpToken(parsed.data.code, secretToCheck);
    if (!valid) {
      return NextResponse.json({ error: "Invalid 6-digit TOTP verification code." }, { status: 401 });
    }

    if (enrolling && parsed.data.setupSecret && parsed.data.enable !== false) {
      await saveUserTotpSecret(session.userId, session.workspaceId, parsed.data.setupSecret, true);
    }

    await revokeCurrentSession();
    await issueSessionCookie({
      sessionId: crypto.randomUUID(),
      userId: session.userId,
      workspaceId: session.workspaceId,
      email: session.email,
      name: session.name,
      role: session.role,
      isSuperAdmin: session.isSuperAdmin,
      emailVerified: session.emailVerified ?? true,
      twoFactorVerified: true,
      totpEnabled: true,
    });

    const tenant = withWorkspaceScope(session.workspaceId);
    await tenant.auditLogs.insert({
      actor: session.name,
      action: enrolling ? "AUTH_2FA_ENABLED" : "AUTH_2FA_VERIFIED",
      target: session.email,
      metadata: { method: "TOTP_RFC6238" },
    });

    return NextResponse.json({ ok: true, twoFactorVerified: true, totpEnabled: true });
  } catch (err) {
    return errorResponse(err);
  }
}
