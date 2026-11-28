import crypto from "crypto";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { sendVerificationOtpEmail } from "@/lib/server/mailer";
import { emailVerifications, users } from "@/lib/server/schema";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/resend-otp:${clientIp(request)}`, 5, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = (await request.json().catch(() => ({}))) as { email?: string };
    const session = await requireSession({ allowUnverifiedEmail: true }).catch(() => null);
    const targetEmail = (body.email || session?.email || "").trim().toLowerCase();
    if (!targetEmail) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL database required." }, { status: 503 });

    const userRows = await db.select().from(users).where(eq(users.email, targetEmail)).limit(1);
    const u = userRows[0];
    if (!u) return NextResponse.json({ error: "Account not found." }, { status: 404 });

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = crypto.createHash("sha256").update(code).digest("hex");
    await db.insert(emailVerifications).values({
      id: crypto.randomUUID(),
      userId: u.id,
      email: u.email,
      codeHash,
      purpose: "verify_email",
      expiresAt: new Date(Date.now() + 15 * 60_000),
      used: false,
    });

    const mailRes = await sendVerificationOtpEmail(u.email, u.name, code);
    if (!mailRes.delivered) {
      return NextResponse.json({ error: "We couldn't send the verification email. Please try again shortly." }, { status: 502 });
    }
    return NextResponse.json({
      ok: true,
      delivered: mailRes.delivered,
      provider: mailRes.provider,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
