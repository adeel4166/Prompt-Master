import crypto from "crypto";
import type { AIProviderId } from "@/lib/types";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export interface CliSessionSecretPayload {
  session_id: string;
  account_email: string;
  expires_at: string;
  cli_binary_hash: string;
  provider: AIProviderId;
  subscription_plan?: string;
  /** "workspace" = signed in with the workspace's own subscription in an isolated CLI home. */
  kind?: "workspace";
  /** Claude long-lived OAuth token from `claude setup-token`. */
  oauth_token?: string;
  /** Encrypted backup of the CLI credential files (Codex / Gemini), keyed by path relative to the CLI home. */
  cred_files?: Record<string, string>;
}

function getMasterKey(): Buffer {
  const raw = process.env.MASTER_ENCRYPTION_KEY || process.env.ENCRYPTION_MASTER_KEY;
  if (raw && /^[0-9a-fA-F]{64}$/.test(raw.trim())) {
    return Buffer.from(raw.trim(), "hex");
  }
  if (!raw || raw.trim().length < 32) {
    throw new Error("MASTER_ENCRYPTION_KEY must be set (64 hex chars, or a 32+ char passphrase).");
  }
  return crypto.createHash("sha256").update(raw).digest();
}

/**
 * Encrypts sensitive plaintext using AES-256-GCM bound to workspaceId via AAD.
 * Any attempt to decrypt Workspace A's secret under Workspace B's context fails GCM authentication.
 * Format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
export function encryptSecret(plaintext: string, workspaceId: string): string {
  if (!plaintext) throw new Error("Cannot encrypt empty secret.");
  if (!workspaceId) throw new Error("workspaceId is required for AAD tenant binding.");

  const key = getMasterKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(Buffer.from(`workspace:${workspaceId}`, "utf8"));

  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

/**
 * Decrypts an AES-256-GCM payload and validates its workspaceId AAD tag.
 */
export function decryptSecret(payload: string, workspaceId: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format.");
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64"), {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(`workspace:${workspaceId}`, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ctB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Safe masked preview (e.g. `sk-ant-...9f2a`). Never exposes raw key material.
 */
export function maskApiKey(rawKey: string, provider: AIProviderId): string {
  const trimmed = rawKey.trim();
  if (trimmed.includes("••") || trimmed.includes("...")) return trimmed;
  if (trimmed.length >= 12) {
    const prefixLen = trimmed.startsWith("sk-ant-") ? 7 : trimmed.startsWith("sk-proj-") ? 8 : 6;
    return `${trimmed.slice(0, prefixLen)}...${trimmed.slice(-4)}`;
  }
  const prefix = provider === "anthropic" ? "sk-ant-" : provider === "openai" ? "sk-proj-" : "AIzaSy";
  return `${prefix}...${trimmed.slice(-4) || "vault"}`;
}

export function encryptCliSessionMetadata(meta: CliSessionSecretPayload, workspaceId: string): string {
  return encryptSecret(JSON.stringify(meta), workspaceId);
}

export function decryptCliSessionMetadata(ciphertext: string, workspaceId: string): CliSessionSecretPayload {
  return JSON.parse(decryptSecret(ciphertext, workspaceId)) as CliSessionSecretPayload;
}

export function computeCliBinaryHash(provider: AIProviderId, cliCommand: string): string {
  return `sha256:${crypto
    .createHash("sha256")
    .update(`official-unmodified-cli:${provider}:${cliCommand}`)
    .digest("hex")
    .slice(0, 32)}`;
}
