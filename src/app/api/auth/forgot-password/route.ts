import crypto from "crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getMysqlDb } from "@/lib/server/db";
import { sendPasswordResetEmail } from "@/lib/server/mailer";
import { emailVerifications, users } from "@/lib/server/schema";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

const forgotSchema = z.object({
  email: z.string().email(),
});

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/forgot-password:${clientIp(request)}`, 5, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = await request.json();
    const parsed = forgotSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Valid email is required." }, { status: 400 });
    }

    const emailLower = parsed.data.email.trim().toLowerCase();
    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL database required." }, { status: 503 });

    const rows = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);
    const u = rows[0];
    if (!u) {
      // Return generic success to avoid email enumeration
      return NextResponse.json({ ok: true, message: "If an account exists, a 6-digit reset code has been emailed." });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = crypto.createHash("sha256").update(code).digest("hex");
    await db.insert(emailVerifications).values({
      id: crypto.randomUUID(),
      userId: u.id,
      email: u.email,
      codeHash,
      purpose: "reset_password",
      expiresAt: new Date(Date.now() + 15 * 60_000),
      used: false,
    });

    const mailRes = await sendPasswordResetEmail(u.email, u.name, code);
    return NextResponse.json({
      ok: true,
      delivered: mailRes.delivered,
      provider: mailRes.provider,
      message: "A 6-digit password reset code has been sent to your email.",
    });
  } catch (err) {
    return errorResponse(err);
  }
}
