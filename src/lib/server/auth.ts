import crypto from "crypto";
import { cookies } from "next/headers";
import * as OTPAuth from "otpauth";
import { eq } from "drizzle-orm";
import { PRODUCT_SHORT_NAME } from "@/lib/config";
import type { TeamRole } from "@/lib/types";
import { getMysqlDb } from "./db";
import { platformPlans, platformSettings, sessions, users, workspaceMembers, workspaces } from "./schema";
import { decryptSecret, encryptSecret } from "./crypto";

export const SESSION_COOKIE_NAME = "pm_session";
export const ADMIN_SESSION_COOKIE_NAME = "pm_admin_session";

export interface VerifiedSession {
  sessionId: string;
  userId: string;
  workspaceId: string;
  email: string;
  name: string;
  role: TeamRole;
  isSuperAdmin: boolean;
  emailVerified?: boolean;
  twoFactorVerified: boolean;
  totpEnabled: boolean;
  exp: number;
}

function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must be set (at least 32 characters) to sign sessions.");
  }
  return secret;
}

function requireDb() {
  const db = getMysqlDb();
  if (!db) throw new Error("DATABASE_URL (MySQL) is required.");
  return db;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hashHex, "hex");
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function generateTotpSetup(email: string): { base32: string; otpauthUrl: string } {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: PRODUCT_SHORT_NAME,
    label: email,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret,
  });
  return { base32: secret.base32, otpauthUrl: totp.toString() };
}

export function getCurrentTotpCode(secretBase32: string): string {
  const totp = new OTPAuth.TOTP({
    issuer: PRODUCT_SHORT_NAME,
    label: "workspace-owner",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  return totp.generate();
}

export function verifyTotpToken(code: string, secretBase32?: string | null): boolean {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return false;

  if (!secretBase32) return false;
  const secret = secretBase32;
  const totp = new OTPAuth.TOTP({
    issuer: PRODUCT_SHORT_NAME,
    label: "workspace-owner",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  return totp.validate({ token: clean, window: 1 }) !== null;
}

function signSession(session: VerifiedSession): string {
  const encoded = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(rawToken: string | undefined | null): VerifiedSession | null {
  if (!rawToken) return null;
  const parts = rawToken.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac("sha256", getAuthSecret()).update(encoded).digest("base64url");

  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as VerifiedSession;
    if (!parsed.workspaceId || !parsed.userId || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function issueSessionCookie(payload: Omit<VerifiedSession, "exp">): Promise<VerifiedSession> {
  const ttlSeconds = 60 * 60 * 24 * 7;
  const full: VerifiedSession = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const token = signSession(full);
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  const db = requireDb();
  {
    await db.insert(sessions).values({
      id: full.sessionId,
      userId: full.userId,
      workspaceId: full.workspaceId,
      tokenHash,
      twoFactorVerified: full.twoFactorVerified,
      expiresAt: new Date(full.exp * 1000),
    });
  }

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ttlSeconds,
  });

  return full;
}

export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (raw) {
    const db = getMysqlDb();
    if (db) {
      const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
      await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    }
  }
  cookieStore.delete(SESSION_COOKIE_NAME);
}

/**
 * Always extracts workspaceId from the verified HTTP-only server session cookie.
 * NEVER trusts client-provided workspace_id headers or body fields.
 */
export interface RequireSessionOptions {
  /** Allow a password-authenticated session that has not passed TOTP yet (2FA endpoints only). */
  allowPending2fa?: boolean;
  /** Allow a session whose email is not verified yet (verify-email / resend endpoints only). */
  allowUnverifiedEmail?: boolean;
}

export async function requireSession(opts: RequireSessionOptions = {}): Promise<VerifiedSession> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const verified = verifySessionToken(raw);
  if (!verified || !raw) throw new Error("UNAUTHORIZED");

  // Signed cookies must also map to a live (non-revoked, non-expired) session row and an active user.
  const db = requireDb();
  const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
  const rows = await db
    .select({ expiresAt: sessions.expiresAt, status: users.status })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);
  const row = rows[0];
  if (!row || row.status === "banned" || new Date(row.expiresAt).getTime() < Date.now()) {
    throw new Error("UNAUTHORIZED");
  }
  if (verified.totpEnabled && !verified.twoFactorVerified && !opts.allowPending2fa) {
    throw new Error("TWO_FACTOR_REQUIRED");
  }
  if (verified.emailVerified === false && !opts.allowUnverifiedEmail) {
    throw new Error("EMAIL_NOT_VERIFIED");
  }
  return verified;
}

export async function issueAdminSessionCookie(payload: {
  userId: string;
  email: string;
  name: string;
}): Promise<VerifiedSession> {
  const ttlSeconds = 60 * 60 * 12; // 12h admin session
  const full: VerifiedSession = {
    sessionId: crypto.randomUUID(),
    userId: payload.userId,
    workspaceId: "platform-admin",
    email: payload.email,
    name: payload.name,
    role: "Owner",
    isSuperAdmin: true,
    twoFactorVerified: true,
    totpEnabled: false,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const token = signSession(full);
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ttlSeconds,
  });
  return full;
}

export async function revokeAdminSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_SESSION_COOKIE_NAME);
}

export async function authenticateSuperAdmin(email: string, password: string): Promise<{
  userId: string;
  email: string;
  name: string;
} | null> {
  const emailLower = email.trim().toLowerCase();
  const db = getMysqlDb();
  if (db) {
    const rows = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);
    const u = rows[0];
    if (!u || !u.isSuperAdmin || u.status === "banned" || !verifyPassword(password, u.passwordHash)) {
      return null;
    }
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
    return { userId: u.id, email: u.email, name: u.name };
  }
  throw new Error("DATABASE_URL (MySQL) is required.");
}

export async function requireSuperAdmin(): Promise<VerifiedSession> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(ADMIN_SESSION_COOKIE_NAME)?.value;
  const verified = verifySessionToken(raw);
  if (!verified || !verified.isSuperAdmin) {
    throw new Error("FORBIDDEN_SUPER_ADMIN");
  }
  const db = getMysqlDb();
  if (db) {
    const rows = await db
      .select({ isSuperAdmin: users.isSuperAdmin, status: users.status })
      .from(users)
      .where(eq(users.id, verified.userId))
      .limit(1);
    if (!rows[0]?.isSuperAdmin || rows[0].status === "banned") {
      throw new Error("FORBIDDEN_SUPER_ADMIN");
    }
  }
  return verified;
}

export async function registerUserAndWorkspace(input: {
  name: string;
  email: string;
  password: string;
  workspaceName?: string;
}): Promise<{ userId: string; workspaceId: string; email: string; name: string; role: TeamRole }> {
  const emailLower = input.email.trim().toLowerCase();
  const userId = crypto.randomUUID();
  const workspaceId = crypto.randomUUID();
  const passwordHash = hashPassword(input.password);
  const wsName = input.workspaceName?.trim() || `${input.name.split(" ")[0]}'s AI Studio`;

  const db = getMysqlDb();
  if (db) {
    const existing = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);
    if (existing.length > 0) {
      throw new Error("An account with this email already exists.");
    }
    const [settings] = await db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1);
    if (settings && !settings.signupsEnabled) {
      throw new Error("New sign-ups are currently closed.");
    }
    const [freePlan] = await db.select().from(platformPlans).where(eq(platformPlans.id, "Free")).limit(1);
    if (!freePlan) throw new Error("Platform plans are not configured (run the bootstrap seed).");
    await db.insert(workspaces).values({
      id: workspaceId,
      name: wsName,
      plan: "Free",
      status: "active",
      companyPaused: false,
      monthlyBudgetUsd: 250,
      dailyTokenLimit: 1_500_000,
      storageUsedGb: 0,
      storageQuotaGb: freePlan.storageQuotaGb,
      maxAgents: freePlan.maxAgents,
      monthlySandboxCap: freePlan.monthlySandboxCap,
      onboardingCompleted: false,
      githubOrg: "",
      template: "Startup",
    });
    await db.insert(users).values({
      id: userId,
      name: input.name.trim(),
      email: emailLower,
      passwordHash,
      emailVerified: false,
      totpSecretEncrypted: null,
      totpEnabled: false,
      isSuperAdmin: false,
      status: "active",
      lastLoginAt: new Date(),
    });
    await db.insert(workspaceMembers).values({
      id: crypto.randomUUID(),
      workspaceId,
      userId,
      role: "Owner",
    });
    return { userId, workspaceId, email: emailLower, name: input.name.trim(), role: "Owner" };
  }

  throw new Error("DATABASE_URL (MySQL) is required.");
}

export async function authenticateUser(email: string, password: string): Promise<{
  userId: string;
  workspaceId: string;
  email: string;
  name: string;
  role: TeamRole;
  isSuperAdmin: boolean;
  emailVerified: boolean;
  totpEnabled: boolean;
  onboardingCompleted: boolean;
} | null> {
  const emailLower = email.trim().toLowerCase();
  const db = getMysqlDb();
  if (db) {
    const rows = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);
    const u = rows[0];
    if (!u || u.status === "banned" || !verifyPassword(password, u.passwordHash)) return null;
    if (!u.isSuperAdmin) {
      const [settings] = await db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1);
      if (settings?.maintenanceMode) throw new Error("MAINTENANCE_MODE");
    }
    const memRows = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, u.id))
      .limit(1);
    const m = memRows[0];
    if (!m) return null;
    const wsRows = await db.select({ onboardingCompleted: workspaces.onboardingCompleted }).from(workspaces).where(eq(workspaces.id, m.workspaceId)).limit(1);
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
    return {
      userId: u.id,
      workspaceId: m.workspaceId,
      email: u.email,
      name: u.name,
      role: m.role,
      isSuperAdmin: u.isSuperAdmin,
      emailVerified: u.emailVerified,
      totpEnabled: u.totpEnabled,
      onboardingCompleted: wsRows[0]?.onboardingCompleted ?? true,
    };
  }

  throw new Error("DATABASE_URL (MySQL) is required.");
}

export async function getUserTotpSecret(userId: string, workspaceId: string): Promise<string | null> {
  const db = getMysqlDb();
  if (db) {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const enc = rows[0]?.totpSecretEncrypted;
    return enc ? decryptSecret(enc, workspaceId) : null;
  }
  throw new Error("DATABASE_URL (MySQL) is required.");
}

export async function saveUserTotpSecret(userId: string, workspaceId: string, base32Secret: string, enabled: boolean): Promise<void> {
  const encrypted = encryptSecret(base32Secret, workspaceId);
  const db = getMysqlDb();
  if (db) {
    await db
      .update(users)
      .set({ totpSecretEncrypted: encrypted, totpEnabled: enabled })
      .where(eq(users.id, userId));
    return;
  }
  throw new Error("DATABASE_URL (MySQL) is required.");
}
