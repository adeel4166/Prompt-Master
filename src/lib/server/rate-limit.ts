/**
 * Fixed-window in-process rate limiter for auth endpoints (single web process under PM2).
 * Keys are hashed client IP + route (+ account), so attempts are throttled per source and per account.
 */
import crypto from "crypto";

declare global {
  // eslint-disable-next-line no-var
  var __pmRateLimit: Map<string, { count: number; resetAt: number }> | undefined;
}

function store() {
  if (!globalThis.__pmRateLimit) globalThis.__pmRateLimit = new Map();
  return globalThis.__pmRateLimit;
}

export function clientIp(request: Request): string {
  // nginx overwrites X-Real-IP with $remote_addr, so it can't be spoofed by the client
  // (unlike the first entry of X-Forwarded-For).
  const real = request.headers.get("x-real-ip");
  if (real) return real.trim();
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",").pop() || "unknown").trim();
}

/** Returns seconds to wait if the limit is exceeded, otherwise null (and counts the attempt). */
export function rateLimit(key: string, limit: number, windowMs: number): number | null {
  const k = crypto.createHash("sha256").update(key).digest("hex");
  const now = Date.now();
  const map = store();
  if (map.size > 50_000) {
    for (const [mk, v] of map) if (v.resetAt <= now) map.delete(mk);
  }
  const entry = map.get(k);
  if (!entry || entry.resetAt <= now) {
    map.set(k, { count: 1, resetAt: now + windowMs });
    return null;
  }
  entry.count += 1;
  if (entry.count > limit) return Math.ceil((entry.resetAt - now) / 1000);
  return null;
}

export function tooManyRequests(retryAfterSec: number): Response {
  return new Response(
    JSON.stringify({ error: `Too many attempts. Try again in ${Math.ceil(retryAfterSec / 60)} minute(s).` }),
    { status: 429, headers: { "Content-Type": "application/json", "Retry-After": String(retryAfterSec) } }
  );
}
