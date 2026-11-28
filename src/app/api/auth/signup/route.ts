import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { issueSessionCookie, registerUserAndWorkspace } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { sendVerificationOtpEmail } from "@/lib/server/mailer";
import { emailVerifications } from "@/lib/server/schema";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";

const signupSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  workspaceName: z.string().min(1).max(120).optional(),
});

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/signup:${clientIp(request)}`, 5, 60 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = await request.json();
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid signup details", details: parsed.error.flatten() }, { status: 400 });
    }

    const account = await registerUserAndWorkspace(parsed.data);

    // Generate 6-digit OTP and persist SHA-256 hash in email_verifications (15 min expiry)
    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = crypto.createHash("sha256").update(code).digest("hex");
    const db = getMysqlDb();
    if (db) {
      await db.insert(emailVerifications).values({
        id: crypto.randomUUID(),
        userId: account.userId,
        email: account.email,
        codeHash,
        purpose: "verify_email",
        expiresAt: new Date(Date.now() + 15 * 60_000),
        used: false,
      });
    }

    const mailRes = await sendVerificationOtpEmail(account.email, account.name, code);

    await issueSessionCookie({
      sessionId: crypto.randomUUID(),
      userId: account.userId,
      workspaceId: account.workspaceId,
      email: account.email,
      name: account.name,
      role: account.role,
      isSuperAdmin: false,
      emailVerified: false,
      twoFactorVerified: true,
      totpEnabled: false,
    });

    const tenant = withWorkspaceScope(account.workspaceId);
    await tenant.auditLogs.insert({
      actor: account.name,
      action: "AUTH_SIGNUP",
      target: account.email,
      metadata: {
        role: account.role,
        workspaceId: account.workspaceId,
        emailOtpSent: mailRes.delivered,
        mailProvider: mailRes.provider,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        requiresVerification: true,
        redirectTo: "/verify-email",
        mailProvider: mailRes.provider,
        user: account,
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
