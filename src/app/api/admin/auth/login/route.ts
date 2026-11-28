import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateSuperAdmin, issueAdminSessionCookie } from "@/lib/server/auth";
import { logPlatformAudit } from "@/lib/server/super-admin";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/server/rate-limit";
import { errorResponse } from "@/lib/server/http-errors";

const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    {
      const wait = rateLimit(`admin/auth/login:${clientIp(request)}`, 5, 15 * 60_000);
      if (wait) return tooManyRequests(wait);
    }
    const body = await request.json();
    const parsed = adminLoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Admin email and password are required." }, { status: 400 });
    }

    const admin = await authenticateSuperAdmin(parsed.data.email, parsed.data.password);
    if (!admin) {
      return NextResponse.json({ error: "Invalid Super Admin credentials." }, { status: 401 });
    }

    const session = await issueAdminSessionCookie(admin);
    await logPlatformAudit(session, "SUPER_ADMIN_LOGIN", "admin_user", admin.userId);

    return NextResponse.json({
      ok: true,
      admin: { id: admin.userId, name: admin.name, email: admin.email },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
