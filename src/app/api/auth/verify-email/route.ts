import crypto from "crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { issueSessionCookie, requireSession } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { emailVerifications, users } from "@/lib/server/schema";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

const verifySchema = z.object({
  email: z.string().email().optional(),
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit verification code"),
});

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/verify-email:${clientIp(request)}`, 10, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = await request.json();
    const parsed = verifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Please enter a valid 6-digit OTP code." }, { status: 400 });
    }

    const session = await requireSession({ allowUnverifiedEmail: true }).catch(() => null);
    const targetEmail = (parsed.data.email || session?.email || "").trim().toLowerCase();
    if (!targetEmail) {
      return NextResponse.json({ error: "Email address is required." }, { status: 400 });
    }

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL database required." }, { status: 503 });

    const codeHash = crypto.createHash("sha256").update(parsed.data.code).digest("hex");
    const matches = await db
      .select()
      .from(emailVerifications)
      .where(
        and(
          eq(emailVerifications.email, targetEmail),
          eq(emailVerifications.purpose, "verify_email"),
          eq(emailVerifications.codeHash, codeHash),
          eq(emailVerifications.used, false),
          gt(emailVerifications.expiresAt, new Date())
        )
      )
      .orderBy(desc(emailVerifications.createdAt))
      .limit(1);

    const record = matches[0];
    if (!record) {
      // If user was already verified (e.g., retry after transient error), refresh session cookie cleanly
      if (session) {
        const userRows = await db
          .select({ emailVerified: users.emailVerified })
          .from(users)
          .where(eq(users.id, session.userId))
          .limit(1);
        if (userRows[0]?.emailVerified) {
          await issueSessionCookie({
            sessionId: crypto.randomUUID(),
            userId: session.userId,
            workspaceId: session.workspaceId,
            email: session.email,
            name: session.name,
            role: session.role,
            isSuperAdmin: session.isSuperAdmin,
            emailVerified: true,
            twoFactorVerified: session.twoFactorVerified,
            totpEnabled: session.totpEnabled,
          });
          return NextResponse.json({ ok: true, redirectTo: "/onboarding" });
        }
      }
      return NextResponse.json({ error: "Invalid or expired verification code." }, { status: 400 });
    }

    await db.update(emailVerifications).set({ used: true }).where(eq(emailVerifications.id, record.id));
    await db.update(users).set({ emailVerified: true }).where(eq(users.id, record.userId));

    if (session && session.userId === record.userId) {
      await issueSessionCookie({
        sessionId: crypto.randomUUID(),
        userId: session.userId,
        workspaceId: session.workspaceId,
        email: session.email,
        name: session.name,
        role: session.role,
        isSuperAdmin: session.isSuperAdmin,
        emailVerified: true,
        twoFactorVerified: session.twoFactorVerified,
        totpEnabled: session.totpEnabled,
      });
      await withWorkspaceScope(session.workspaceId).auditLogs.insert({
        actor: session.name,
        action: "AUTH_EMAIL_VERIFIED",
        target: session.email,
      });
    }

    return NextResponse.json({ ok: true, redirectTo: "/onboarding" });
  } catch (err) {
    return errorResponse(err);
  }
}
