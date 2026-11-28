import crypto from "crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { hashPassword } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { emailVerifications, users } from "@/lib/server/schema";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

const resetSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, "6-digit code required"),
  newPassword: z.string().min(8).max(128),
});

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/reset-password:${clientIp(request)}`, 10, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = await request.json();
    const parsed = resetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Provide valid email, 6-digit code, and 8+ character password." }, { status: 400 });
    }

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL database required." }, { status: 503 });

    const emailLower = parsed.data.email.trim().toLowerCase();
    const codeHash = crypto.createHash("sha256").update(parsed.data.code).digest("hex");

    const matches = await db
      .select()
      .from(emailVerifications)
      .where(
        and(
          eq(emailVerifications.email, emailLower),
          eq(emailVerifications.purpose, "reset_password"),
          eq(emailVerifications.codeHash, codeHash),
          eq(emailVerifications.used, false),
          gt(emailVerifications.expiresAt, new Date())
        )
      )
      .orderBy(desc(emailVerifications.createdAt))
      .limit(1);

    const record = matches[0];
    if (!record) {
      return NextResponse.json({ error: "Invalid or expired reset code." }, { status: 400 });
    }

    await db.update(emailVerifications).set({ used: true }).where(eq(emailVerifications.id, record.id));
    await db
      .update(users)
      .set({ passwordHash: hashPassword(parsed.data.newPassword), emailVerified: true })
      .where(eq(users.id, record.userId));

    return NextResponse.json({ ok: true, message: "Password updated successfully. You can now sign in." });
  } catch (err) {
    return errorResponse(err);
  }
}
