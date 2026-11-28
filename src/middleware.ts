import { NextResponse, type NextRequest } from "next/server";

const USER_SESSION_COOKIE = "pm_session";
const ADMIN_SESSION_COOKIE = "pm_admin_session";

function decodeSessionCookie(raw: string | undefined): {
  userId?: string;
  workspaceId?: string;
  isSuperAdmin?: boolean;
  emailVerified?: boolean;
  totpEnabled?: boolean;
  twoFactorVerified?: boolean;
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
      totpEnabled?: boolean;
      twoFactorVerified?: boolean;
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

  // 0. API gate: return a clean 401 JSON for requests without a (non-expired) session cookie.
  //    Route handlers still fully verify the signature and the DB session row.
  if (pathname.startsWith("/api/")) {
    if (pathname.startsWith("/api/auth/") || pathname === "/api/admin/auth/login" || pathname === "/api/admin/auth/logout") {
      return NextResponse.next();
    }
    const isAdminApi = pathname.startsWith("/api/admin/");
    const sess = decodeSessionCookie(request.cookies.get(isAdminApi ? ADMIN_SESSION_COOKIE : USER_SESSION_COOKIE)?.value);
    if (!sess || (isAdminApi && !sess.isSuperAdmin)) {
      return NextResponse.json({ error: isAdminApi ? "Super Admin session required." : "Not signed in." }, { status: 401 });
    }
    if (!isAdminApi && sess.totpEnabled && !sess.twoFactorVerified) {
      return NextResponse.json({ error: "Two-factor verification required." }, { status: 401 });
    }
    return NextResponse.next();
  }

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
    if (userSession.totpEnabled && !userSession.twoFactorVerified) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("step", "2fa");
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/onboarding/:path*", "/admin/:path*", "/api/:path*"],
};
