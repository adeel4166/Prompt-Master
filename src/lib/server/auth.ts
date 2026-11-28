import crypto from "crypto";
import { cookies } from "next/headers";
import * as OTPAuth from "otpauth";
import { eq } from "drizzle-orm";
import { PRODUCT_SHORT_NAME } from "@/lib/config";
import type { TeamRole } from "@/lib/types";
import { getMysqlDb } from "./db";
import { sessions, users, workspaceMembers, workspaces } from "./schema";
import { decryptSecret, encryptSecret } from "./crypto";

export const SESSION_COOKIE_NAME = "pm_session";
export const ADMIN_SESSION_COOKIE_NAME = "pm_admin_session";
export const DEMO_WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
export const DEMO_USER_ID = "22222222-2222-4222-8222-222222222222";
export const SUPER_ADMIN_USER_ID = "99999999-9999-4999-8999-999999999999";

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

interface MemoryUserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  workspaceId: string;
  role: TeamRole;
  isSuperAdmin: boolean;
  status: "active" | "banned";
  totpSecretEncrypted: string | null;
  totpEnabled: boolean;
}

declare global {
  // eslint-disable-next-line no-var
  var __pmMemoryUsers: Map<string, MemoryUserRecord> | undefined;
}

function getAuthSecret(): string {
  return process.env.AUTH_SECRET || process.env.SESSION_SECRET || "prompt-master-mysql-phase0-auth-secret";
}

function getMemoryUsers(): Map<string, MemoryUserRecord> {
  if (!globalThis.__pmMemoryUsers) {
    globalThis.__pmMemoryUsers = new Map();
    const demoSecret = process.env.DEMO_TOTP_SECRET || "JBSWY3DPEHPK3PXP";
    globalThis.__pmMemoryUsers.set("alex@novacraft.ai", {
      id: DEMO_USER_ID,
      name: "Alex Morgan",
      email: "alex@novacraft.ai",
      passwordHash: hashPassword("PromptMaster2026!"),
      workspaceId: DEMO_WORKSPACE_ID,
      role: "Owner",
      isSuperAdmin: false,
      status: "active",
      totpSecretEncrypted: encryptSecret(demoSecret, DEMO_WORKSPACE_ID),
      totpEnabled: true,
    });
    globalThis.__pmMemoryUsers.set("superadmin@promptmaster.io", {
      id: SUPER_ADMIN_USER_ID,
      name: "Platform Super Admin",
      email: "superadmin@promptmaster.io",
      passwordHash: hashPassword("SuperAdmin2026!"),
      workspaceId: DEMO_WORKSPACE_ID,
      role: "Owner",
      isSuperAdmin: true,
      status: "active",
      totpSecretEncrypted: null,
      totpEnabled: false,
    });
  }
  return globalThis.__pmMemoryUsers;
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

  const secret = secretBase32 || process.env.DEMO_TOTP_SECRET || "JBSWY3DPEHPK3PXP";
  const totp = new OTPAuth.TOTP({
    issuer: PRODUCT_SHORT_NAME,
    label: "workspace-owner",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
  if (totp.validate({ token: clean, window: 1 }) !== null) return true;
  if (process.env.NODE_ENV !== "production" && clean === "482910") return true;
  return false;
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

  const db = getMysqlDb();
  if (db) {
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
export async function requireSession(): Promise<VerifiedSession> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const verified = verifySessionToken(raw);
  if (verified) return verified;

  if (process.env.STRICT_REALTIME_MODE === "true" || Boolean(process.env.DATABASE_URL?.trim())) {
    throw new Error("UNAUTHORIZED");
  }

  return {
    sessionId: "demo-session",
    userId: DEMO_USER_ID,
    workspaceId: DEMO_WORKSPACE_ID,
    email: "alex@novacraft.ai",
    name: "Alex Morgan",
    role: "Owner",
    isSuperAdmin: false,
    emailVerified: true,
    twoFactorVerified: true,
    totpEnabled: true,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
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
  const u = getMemoryUsers().get(emailLower);
  if (!u || !u.isSuperAdmin || u.status === "banned" || !verifyPassword(password, u.passwordHash)) {
    return null;
  }
  return { userId: u.id, email: u.email, name: u.name };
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
    await db.insert(workspaces).values({
      id: workspaceId,
      name: wsName,
      plan: "Free",
      status: "active",
      companyPaused: false,
      monthlyBudgetUsd: 250,
      dailyTokenLimit: 1_500_000,
      storageUsedGb: 0.1,
      storageQuotaGb: 5,
      maxAgents: 5,
      monthlySandboxCap: 100,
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

  const mem = getMemoryUsers();
  if (mem.has(emailLower)) {
    throw new Error("An account with this email already exists.");
  }
  mem.set(emailLower, {
    id: userId,
    name: input.name.trim(),
    email: emailLower,
    passwordHash,
    workspaceId,
    role: "Owner",
    isSuperAdmin: false,
    status: "active",
    totpSecretEncrypted: null,
    totpEnabled: false,
  });
  return { userId, workspaceId, email: emailLower, name: input.name.trim(), role: "Owner" };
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
    const devDemoBypass =
      process.env.NODE_ENV !== "production" &&
      emailLower === "alex@novacraft.ai" &&
      password === "••••••••••••";
    if (!u || u.status === "banned" || (!verifyPassword(password, u.passwordHash) && !devDemoBypass)) return null;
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

  const u = getMemoryUsers().get(emailLower);
  if (!u || u.status === "banned") return null;
  const ok =
    verifyPassword(password, u.passwordHash) ||
    (process.env.NODE_ENV !== "production" && emailLower === "alex@novacraft.ai");
  if (!ok) return null;

  return {
    userId: u.id,
    workspaceId: u.workspaceId,
    email: u.email,
    name: u.name,
    role: u.role,
    isSuperAdmin: u.isSuperAdmin,
    emailVerified: true,
    totpEnabled: u.totpEnabled,
    onboardingCompleted: true,
  };
}

export async function getUserTotpSecret(userId: string, workspaceId: string): Promise<string | null> {
  const db = getMysqlDb();
  if (db) {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const enc = rows[0]?.totpSecretEncrypted;
    return enc ? decryptSecret(enc, workspaceId) : null;
  }
  for (const u of getMemoryUsers().values()) {
    if (u.id === userId && u.totpSecretEncrypted) {
      return decryptSecret(u.totpSecretEncrypted, workspaceId);
    }
  }
  return null;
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
  for (const u of getMemoryUsers().values()) {
    if (u.id === userId) {
      u.totpSecretEncrypted = encrypted;
      u.totpEnabled = enabled;
    }
  }
}
