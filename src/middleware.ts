import { NextResponse, type NextRequest } from "next/server";

const USER_SESSION_COOKIE = "pm_session";
const ADMIN_SESSION_COOKIE = "pm_admin_session";

function decodeSessionCookie(raw: string | undefined): {
  userId?: string;
  workspaceId?: string;
  isSuperAdmin?: boolean;
  emailVerified?: boolean;
  exp?: number;
} | null {
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  try {
    const b64 = parts[0].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json) as {
      userId?: string;
      workspaceId?: string;
      isSuperAdmin?: boolean;
      emailVerified?: boolean;
      exp?: number;
    };
    if (!parsed.userId) return null;
    if (typeof parsed.exp === "number" && parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Dedicated Super Admin Portal (/admin/*) — completely isolated from tenant user sessions
  if (pathname.startsWith("/admin")) {
    if (pathname === "/admin/login") {
      return NextResponse.next();
    }
    const adminSession = decodeSessionCookie(request.cookies.get(ADMIN_SESSION_COOKIE)?.value);
    if (!adminSession || !adminSession.isSuperAdmin) {
      return NextResponse.redirect(new URL("/admin/login", request.url));
    }
    return NextResponse.next();
  }

  // 2. Tenant User App (/app/* & /onboarding) — uses pm_session only
  if (pathname.startsWith("/app") || pathname.startsWith("/onboarding")) {
    const userSession = decodeSessionCookie(request.cookies.get(USER_SESSION_COOKIE)?.value);
    if (!userSession || !userSession.workspaceId) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }
    if (userSession.emailVerified === false) {
      return NextResponse.redirect(new URL("/verify-email", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/onboarding/:path*", "/admin/:path*"],
};
