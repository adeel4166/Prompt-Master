import { NextResponse } from "next/server";

const AUTH_ERRORS: Record<string, { status: number; message: string }> = {
  UNAUTHORIZED: { status: 401, message: "Not signed in or session expired." },
  TWO_FACTOR_REQUIRED: { status: 401, message: "Two-factor verification required." },
  EMAIL_NOT_VERIFIED: { status: 403, message: "Verify your email address first." },
  FORBIDDEN_SUPER_ADMIN: { status: 403, message: "Super Admin session required." },
};

/** Maps thrown errors to JSON responses: auth failures → 401/403, everything else → 500. */
export function errorResponse(err: unknown): NextResponse {
  const msg = err instanceof Error ? err.message : String(err);
  const known = AUTH_ERRORS[msg];
  if (known) return NextResponse.json({ error: known.message }, { status: known.status });
  console.error("[api] unhandled error:", msg);
  return NextResponse.json({ error: msg }, { status: 500 });
}
