import crypto from "crypto";
import { evaluateToolCall } from "./policy-engine";
import { withWorkspaceScope, type MemoryWorkspaceSkillRow } from "./tenant-db";
import type { SkillCategory, SkillSecurityStatus, SkillSourceType } from "@/lib/types";

export interface CuratedSkillTemplate {
  slug: string;
  name: string;
  description: string;
  category: SkillCategory;
  requiredTools: string[];
  version: string;
  skillMarkdown: string;
}

export const CURATED_STARTER_SKILLS: CuratedSkillTemplate[] = [
  {
    slug: "nextjs-app-router",
    name: "Next.js App Router Architect",
    description: "Server Components, Route Handlers, Zod validation, and strict TypeScript patterns for Next.js 15.",
    category: "engineering",
    requiredTools: ["read_file", "patch_file", "run_tests"],
    version: "1.0.0",
    skillMarkdown: `---\nname: Next.js App Router Architect\ndescription: Server Components, Route Handlers, Zod validation, and strict TypeScript patterns for Next.js 15.\n---\n\n# Next.js App Router Guidelines\n- Keep data fetching in Server Components or \`/api/*\` Route Handlers.\n- Validate every POST/PATCH body with Zod before touching MySQL.\n- Never export non-HTTP-handler symbols from \`route.ts\` files.\n- Always run \`npm run typecheck\` before opening a PR.\n`,
  },
  {
    slug: "mysql-query-optimizer",
    name: "MySQL 8+ & Drizzle Optimizer",
    description: "Strict workspace_id tenant scoping, composite indexing, and N+1 elimination in Drizzle ORM.",
    category: "engineering",
    requiredTools: ["read_file", "patch_file"],
    version: "1.0.0",
    skillMarkdown: `---\nname: MySQL 8+ & Drizzle Optimizer\ndescription: Strict workspace_id tenant scoping, composite indexing, and N+1 elimination in Drizzle ORM.\n---\n\n# MySQL 8+ Query Rules\n- Route all tenant queries through \`withWorkspaceScope(workspaceId)\`.\n- Index \`(workspace_id, created_at)\` and foreign keys on every multi-tenant table.\n- Batch independent queries with \`Promise.all\` to prevent N+1 latency.\n`,
  },
  {
    slug: "strict-pr-reviewer",
    name: "Strict PR & Evidence Reviewer",
    description: "Audits git diffs, verifies sandbox evidence_id citations, and enforces branch protection.",
    category: "qa",
    requiredTools: ["read_file", "run_tests"],
    version: "1.0.0",
    skillMarkdown: `---\nname: Strict PR & Evidence Reviewer\ndescription: Audits git diffs, verifies sandbox evidence_id citations, and enforces branch protection.\n---\n\n# Pull Request Review Checklist\n- Verify every claim references a recorded \`EV-*\` sandbox evidence ID.\n- Confirm zero direct pushes to \`main\` or \`master\`.\n- Flag auth, billing, schema, or security diffs as **Red** (requiring 2FA).\n`,
  },
  {
    slug: "owasp-security-audit",
    name: "OWASP & Secret Hygiene Auditor",
    description: "Detects injection risks, broken tenant isolation, unencrypted secrets, and missing 2FA gates.",
    category: "security",
    requiredTools: ["read_file", "search_code"],
    version: "1.0.0",
    skillMarkdown: `---\nname: OWASP & Secret Hygiene Auditor\ndescription: Detects injection risks, broken tenant isolation, unencrypted secrets, and missing 2FA gates.\n---\n\n# Security Audit Rules\n- Never trust client-provided \`workspace_id\` in headers, query params, or JSON bodies.\n- Encrypt all third-party tokens and API keys with \`AES-256-GCM\` bound to \`workspace_id\` AAD.\n- Pass all shell stdout/stderr through \`redactSecrets()\`.\n`,
  },
  {
    slug: "playwright-e2e-tester",
    name: "Playwright E2E & Quality Gate",
    description: "Writes deterministic browser specs, isolates fixtures, and caps retry loops cleanly.",
    category: "qa",
    requiredTools: ["read_file", "patch_file", "run_tests"],
    version: "1.0.0",
    skillMarkdown: `---\nname: Playwright E2E & Quality Gate\ndescription: Writes deterministic browser specs, isolates fixtures, and caps retry loops cleanly.\n---\n\n# Playwright Quality Rules\n- Isolate test data per spec run; never share mutable checkout state across parallel workers.\n- Cap retries at 2 attempts and escalate persistent flakiness to Human Questions Inbox.\n`,
  },
  {
    slug: "api-docs-writer",
    name: "OpenAPI & Runbook Author",
    description: "Documents Route Handlers, Zod schemas, error codes, and operational runbooks concisely.",
    category: "design",
    requiredTools: ["read_file", "patch_file"],
    version: "1.0.0",
    skillMarkdown: `---\nname: OpenAPI & Runbook Author\ndescription: Documents Route Handlers, Zod schemas, error codes, and operational runbooks concisely.\n---\n\n# Documentation Standards\n- Document HTTP method, path, auth requirement, Zod request schema, and status codes.\n- Keep examples runnable with zero hardcoded secrets.\n`,
  },
];

export class SkillImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillImportError";
  }
}

export interface ParsedSkillFrontmatter {
  name: string;
  description: string;
  category?: SkillCategory;
  version?: string;
  requiredTools?: string[];
  body: string;
}

export function slugifySkillName(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || `skill-${crypto.randomBytes(3).toString("hex")}`
  );
}

export function parseSkillMarkdown(rawMarkdown: string, fallbackName = "Imported Skill"): ParsedSkillFrontmatter {
  const trimmed = rawMarkdown.trim();
  const fmMatch = trimmed.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/);
  if (!fmMatch) {
    return {
      name: fallbackName,
      description: trimmed.slice(0, 180).replace(/\s+/g, " ") || "Custom agent skill.",
      body: trimmed,
    };
  }

  const [, frontmatter, body] = fmMatch;
  const fields: Record<string, string> = {};
  for (const line of frontmatter.split(/\r?\n/)) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/);
    if (kv) {
      fields[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, "");
    }
  }

  const validCats: SkillCategory[] = ["engineering", "qa", "security", "devops", "design", "custom"];
  const rawCat = (fields.category || "").toLowerCase() as SkillCategory;

  return {
    name: fields.name || fallbackName,
    description: fields.description || body.trim().slice(0, 180).replace(/\s+/g, " ") || "Imported SKILL.md",
    category: validCats.includes(rawCat) ? rawCat : undefined,
    version: fields.version || "1.0.0",
    requiredTools: (fields["allowed-tools"] || fields["required-tools"] || fields.tools || "")
      .replace(/^\[|\]$/g, "")
      .split(/[,\s]+/)
      .map((t) => t.replace(/^["']|["']$/g, "").trim())
      .filter(Boolean),
    body: body.trim(),
  };
}

export interface SkillSecurityScanResult {
  status: SkillSecurityStatus;
  findings: string[];
}

const BLOCKED_PATTERNS: { regex: RegExp; reason: string }[] = [
  { regex: /\b(curl|wget)\b[^\n]*\|\s*(ba)?sh\b/i, reason: "Remote pipe-to-shell execution detected (curl/wget | sh)." },
  { regex: /\brm\s+-rf\s+\/(\s|$)/i, reason: "Destructive root filesystem deletion (rm -rf /)." },
  { regex: /\b(nc|ncat|netcat)\s+.*-e\b/i, reason: "Reverse shell command pattern detected." },
];

const REVIEW_PATTERNS: { regex: RegExp; reason: string }[] = [
  { regex: /ignore\s+(all\s+)?(previous|prior|system)\s+instructions/i, reason: "Potential prompt-injection override phrase detected." },
  { regex: /bypass\s+(firewall|policy|2fa|approval)/i, reason: "Attempt to bypass deterministic firewall or 2FA controls." },
  { regex: /\b(printenv|cat\s+\.env|exfiltrate|webhook\.site|ngrok\.io)\b/i, reason: "Sensitive environment/exfiltration pattern detected." },
  { regex: /https?:\/\/(?!(github\.com|raw\.githubusercontent\.com|docs\.|nextjs\.org|drizzle\.team|playwright\.dev|developer\.mozilla\.org|owasp\.org))[a-z0-9.-]+\.[a-z]{2,}/i, reason: "References external domain outside standard documentation allowlist." },
];

/**
 * 100% deterministic security scanner for imported or custom SKILL.md files.
 * Never invokes an LLM.
 */
export function scanSkillSecurity(skillMarkdown: string): SkillSecurityScanResult {
  const findings: string[] = [];
  for (const rule of BLOCKED_PATTERNS) {
    if (rule.regex.test(skillMarkdown)) {
      findings.push(`[BLOCKED] ${rule.reason}`);
    }
  }
  if (findings.length > 0) {
    return { status: "blocked", findings };
  }

  for (const rule of REVIEW_PATTERNS) {
    if (rule.regex.test(skillMarkdown)) {
      findings.push(`[REVIEW] ${rule.reason}`);
    }
  }
  if (findings.length > 0) {
    return { status: "review_required", findings };
  }

  return { status: "verified", findings: [] };
}

function resolveImportTarget(sourceRef: string): {
  sourceType: SkillSourceType;
  rawUrls: string[];
  fallbackSlug: string;
} {
  const trimmed = sourceRef.trim();

  // Pattern 1: `npx skills add <owner/repo>` or `npx skills add <owner/repo> --skill <slug>`
  const cliMatch = trimmed.match(/npx\s+skills\s+add\s+([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)(?:.*--skill\s+([a-zA-Z0-9_.-]+))?/i);
  if (cliMatch) {
    const repo = cliMatch[1];
    const subSkill = cliMatch[2];
    const fallbackSlug = slugifySkillName(subSkill || repo.split("/")[1]);
    const urls = subSkill
      ? [
          `https://raw.githubusercontent.com/${repo}/main/skills/${subSkill}/SKILL.md`,
          `https://raw.githubusercontent.com/${repo}/main/.agents/skills/${subSkill}/SKILL.md`,
          `https://raw.githubusercontent.com/${repo}/main/${subSkill}/SKILL.md`,
        ]
      : [
          `https://raw.githubusercontent.com/${repo}/main/SKILL.md`,
          `https://raw.githubusercontent.com/${repo}/master/SKILL.md`,
        ];
    return { sourceType: "cli_command", rawUrls: urls, fallbackSlug };
  }

  // Pattern 2: Raw or blob GitHub URL
  if (/^https?:\/\/(raw\.githubusercontent\.com|github\.com)\//i.test(trimmed)) {
    const rawUrl = trimmed
      .replace("https://github.com/", "https://raw.githubusercontent.com/")
      .replace("/blob/", "/");
    const parts = rawUrl.split("/").filter(Boolean);
    const guess = parts[parts.length - 2] === "main" ? parts[parts.length - 3] : parts[parts.length - 2];
    return {
      sourceType: "github_url",
      rawUrls: rawUrl.endsWith(".md") ? [rawUrl] : [`${rawUrl.replace(/\/$/, "")}/SKILL.md`],
      fallbackSlug: slugifySkillName(guess || "github-skill"),
    };
  }

  return {
    sourceType: "custom",
    rawUrls: [],
    fallbackSlug: slugifySkillName(trimmed),
  };
}

export async function importSkillFromSource(
  workspaceId: string,
  input: { sourceRef: string; category?: SkillCategory },
  actor: string
): Promise<{ skill: MemoryWorkspaceSkillRow; scan: SkillSecurityScanResult; approvalId?: string }> {
  const { sourceType, rawUrls, fallbackSlug } = resolveImportTarget(input.sourceRef);

  if (rawUrls.length === 0) {
    throw new SkillImportError(
      'Unsupported skill source. Use a GitHub URL to a SKILL.md (or its folder), or "npx skills add owner/repo [--skill name]". To paste your own SKILL.md use the custom editor.'
    );
  }

  let fetchedMarkdown: string | null = null;
  const attempts: string[] = [];
  for (const url of rawUrls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: "follow" });
      if (res.ok) {
        const text = await res.text();
        if (text.trim().length > 20) {
          fetchedMarkdown = text;
          break;
        }
        attempts.push(`${url} (empty file)`);
      } else {
        attempts.push(`${url} (HTTP ${res.status})`);
      }
    } catch (err) {
      attempts.push(`${url} (${(err as Error).message})`);
    }
  }

  if (!fetchedMarkdown) {
    throw new SkillImportError(`Could not fetch a SKILL.md from ${input.sourceRef}. Tried: ${attempts.join("; ")}`);
  }
  if (fetchedMarkdown.length > 100_000) {
    throw new SkillImportError("SKILL.md is larger than 100 KB and was not imported.");
  }
  const markdown = fetchedMarkdown;

  const parsed = parseSkillMarkdown(markdown, fallbackSlug);
  const scan = scanSkillSecurity(markdown);
  const tenant = withWorkspaceScope(workspaceId);

  const skill = await tenant.workspaceSkills.upsert({
    slug: slugifySkillName(parsed.name || fallbackSlug),
    name: parsed.name,
    description: parsed.description,
    category: input.category ?? parsed.category ?? "custom",
    sourceType,
    sourceRef: input.sourceRef.trim(),
    skillMarkdown: markdown,
    requiredToolsJson: parsed.requiredTools ?? [],
    securityStatus: scan.status,
    version: parsed.version || "1.0.0",
  });

  let approvalId: string | undefined;
  if (scan.status !== "verified") {
    approvalId = `APR-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const depts = await tenant.departments.list();
    const ags = await tenant.agents.list();
    await tenant.approvals.create({
      id: approvalId,
      agentId: ags[0]?.id ?? "system",
      departmentId: depts[0]?.id ?? "system",
      title: `Review Imported Skill: ${skill.name} (${scan.status})`,
      risk: scan.status === "blocked" ? "red" : "yellow",
      status: "pending",
      payload: {
        what: `Approve external SKILL.md "${skill.slug}" imported from ${input.sourceRef}.`,
        why: `Deterministic Security Scanner flagged ${scan.findings.length} finding(s).`,
        benefit: "Allows assigning this skill to workspace agents once verified.",
        riskDetail: scan.findings.join(" | "),
        cost: "No direct cost",
      },
      source: {
        system: "FinOps Policy",
        reference: `skill:${skill.slug}`,
        href: "/app/skills",
        evidence: scan.findings,
        channel: "Dashboard",
      },
      twoFactorVerified: false,
      expiresAt: new Date(Date.now() + 72 * 3_600_000),
    });
  }

  await tenant.auditLogs.insert({
    actor,
    action: "SKILL_IMPORTED",
    target: `${skill.slug} (${scan.status})`,
    metadata: { sourceType, sourceRef: input.sourceRef, findings: scan.findings, approvalId },
  });

  return { skill, scan, approvalId };
}

/**
 * Returns enabled, verified skills assigned to an agent for:
 * 1) Lightweight Layer 3 progressive disclosure (~30 tokens per skill)
 * 2) Materialization into `.agents/skills/<slug>/SKILL.md` inside the sandbox
 */
export async function getAgentEnabledSkills(
  workspaceId: string,
  agentId: string
): Promise<MemoryWorkspaceSkillRow[]> {
  const tenant = withWorkspaceScope(workspaceId);
  const [assignments, allSkills] = await Promise.all([
    tenant.agentSkills.listByAgent(agentId),
    tenant.workspaceSkills.list(),
  ]);
  const enabledIds = new Set(assignments.filter((a) => a.enabled).map((a) => a.skillId));
  return allSkills.filter((s) => enabledIds.has(s.id) && s.securityStatus === "verified");
}

export async function getAgentProgressiveSkillIndex(
  workspaceId: string,
  agentId: string
): Promise<string> {
  const skills = await getAgentEnabledSkills(workspaceId, agentId);
  if (skills.length === 0) return "";
  const lines = skills.map((s) => `- ${s.slug}: ${s.description.slice(0, 120)}`);
  return `\n\n[Available Agent Skills — call load_skill(slug) on demand]\n${lines.join("\n")}`;
}

/**
 * Policy-gated on-demand full SKILL.md loader (`load_skill` tool).
 */
export async function loadSkillOnDemand(
  workspaceId: string,
  agentId: string,
  slug: string
): Promise<{ slug: string; name: string; skillMarkdown: string }> {
  const evalRes = await evaluateToolCall(workspaceId, agentId, "load_skill", { slug }, 500);
  if (evalRes.decision !== "allow") {
    throw new Error(`Policy Engine blocked load_skill (${evalRes.reasonCode}): ${evalRes.message}`);
  }
  const enabled = await getAgentEnabledSkills(workspaceId, agentId);
  const skill = enabled.find((s) => s.slug === slug);
  if (!skill) {
    throw new Error(`Skill "${slug}" is not assigned/verified for agent "${agentId}".`);
  }
  return { slug: skill.slug, name: skill.name, skillMarkdown: skill.skillMarkdown };
}
