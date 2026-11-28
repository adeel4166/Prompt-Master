import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  generateTotpSetup,
  getUserTotpSecret,
  issueSessionCookie,
  requireSession,
  saveUserTotpSecret,
  verifyTotpToken,
} from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const verify2faSchema = z.object({
  code: z.string().min(6).max(8),
  setupSecret: z.string().min(16).optional(),
  enable: z.boolean().optional(),
});

export async function GET() {
  const session = await requireSession();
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
    const session = await requireSession();
    const body = await request.json();
    const parsed = verify2faSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Enter a valid 6-digit authenticator code." }, { status: 400 });
    }

    const secretToCheck =
      parsed.data.setupSecret ?? (await getUserTotpSecret(session.userId, session.workspaceId));

    const valid = verifyTotpToken(parsed.data.code, secretToCheck);
    if (!valid) {
      return NextResponse.json({ error: "Invalid 6-digit TOTP verification code." }, { status: 401 });
    }

    if (parsed.data.setupSecret && parsed.data.enable !== false) {
      await saveUserTotpSecret(session.userId, session.workspaceId, parsed.data.setupSecret, true);
    }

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
      action: parsed.data.setupSecret ? "AUTH_2FA_ENABLED" : "AUTH_2FA_VERIFIED",
      target: session.email,
      metadata: { method: "TOTP_RFC6238" },
    });

    return NextResponse.json({ ok: true, twoFactorVerified: true, totpEnabled: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
