import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateUser, issueSessionCookie } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`auth/login:${clientIp(request)}`, 10, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    const user = await authenticateUser(parsed.data.email, parsed.data.password).catch((e: Error) => {
      if (e.message === "MAINTENANCE_MODE") return "maintenance" as const;
      throw e;
    });
    if (user === "maintenance") {
      return NextResponse.json({ error: "The platform is under maintenance. Please try again later." }, { status: 503 });
    }
    if (!user) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    await issueSessionCookie({
      sessionId: crypto.randomUUID(),
      userId: user.userId,
      workspaceId: user.workspaceId,
      email: user.email,
      name: user.name,
      role: user.role,
      isSuperAdmin: user.isSuperAdmin,
      emailVerified: user.emailVerified,
      twoFactorVerified: !user.totpEnabled,
      totpEnabled: user.totpEnabled,
    });

    const tenant = withWorkspaceScope(user.workspaceId);
    await tenant.auditLogs.insert({
      actor: user.name,
      action: user.totpEnabled ? "AUTH_LOGIN_PENDING_2FA" : "AUTH_LOGIN_SUCCESS",
      target: user.email,
      metadata: { role: user.role },
    });

    return NextResponse.json({
      ok: true,
      requires2FA: user.totpEnabled,
      onboardingCompleted: user.onboardingCompleted,
      user: {
        id: user.userId,
        name: user.name,
        email: user.email,
        role: user.role,
        isSuperAdmin: user.isSuperAdmin,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
