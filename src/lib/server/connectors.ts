import { lookup as dnsLookup } from "dns/promises";
import mysql from "mysql2/promise";
import { maskApiKey } from "./crypto";
import { withWorkspaceScope } from "./tenant-db";
import type {
  ConnectorAuthType,
  ConnectorCategory,
  ConnectorSlug,
  DiscoveredToolJson,
  ScopeDecision,
} from "./schema";

export interface ConnectorCatalogEntry {
  slug: ConnectorSlug;
  name: string;
  category: ConnectorCategory;
  authType: ConnectorAuthType;
  description: string;
  credentialLabel: string;
  credentialPlaceholder: string;
  guideUrl: string;
  guideSteps: string[];
  defaultTools: DiscoveredToolJson[];
  defaultScopeMatrix: Record<string, ScopeDecision>;
}

export const CONNECTOR_CATALOG: ConnectorCatalogEntry[] = [
  {
    slug: "github",
    name: "GitHub App",
    category: "core",
    authType: "oauth2",
    description: "Repository access, agent/* feature branches, automated PRs, and CI status checks.",
    credentialLabel: "GitHub Org or Personal Access Token",
    credentialPlaceholder: "ghp_xxxxxxxxxxxxxxxxxxxx",
    guideUrl: "https://github.com/settings/tokens",
    guideSteps: [
      "Open GitHub → Settings → Developer Settings → Fine-grained tokens (or install our GitHub App).",
      "Grant Contents (Read/Write) and Pull Requests (Read/Write) on selected repos only.",
      "Paste the token below — encrypted with AES-256-GCM bound to your workspace.",
    ],
    defaultTools: [
      { name: "github.read_repo", description: "Read repository files and git history", riskLevel: "low" },
      { name: "github.create_branch", description: "Create agent/* feature branches", riskLevel: "low" },
      { name: "github.open_pr", description: "Open pull requests with QA evidence", riskLevel: "medium" },
      { name: "github.merge_main", description: "Merge PR into protected main branch", riskLevel: "high" },
    ],
    defaultScopeMatrix: {
      "github.read_repo": "allow",
      "github.create_branch": "allow",
      "github.open_pr": "allow",
      "github.merge_main": "hold",
    },
  },
  {
    slug: "discord",
    name: "Discord Control Plane",
    category: "core",
    authType: "api_token",
    description: "24/7 per-company bot for #approvals, #jarvis-ceo, and real-time incident alerts.",
    credentialLabel: "Discord Bot Token",
    credentialPlaceholder: "MTI4NDkwMTIzNDU2Nzg5.Gxxxx.xxxx",
    guideUrl: "https://discord.com/developers/applications",
    guideSteps: [
      "Open Discord Developer Portal → Applications → Your Bot → Bot tab.",
      "Enable Message Content Intent and click Reset Token to copy your bot token.",
      "Invite the bot to your server with Send Messages & Slash Commands permissions.",
    ],
    defaultTools: [
      { name: "discord.post_update", description: "Post task & PR updates to #updates", riskLevel: "low" },
      { name: "discord.request_approval", description: "Send interactive Red/Yellow approval card", riskLevel: "medium" },
      { name: "discord.read_channel", description: "Read executive instructions from #jarvis-ceo", riskLevel: "low" },
    ],
    defaultScopeMatrix: {
      "discord.post_update": "allow",
      "discord.request_approval": "allow",
      "discord.read_channel": "allow",
    },
  },
  {
    slug: "linear",
    name: "Linear",
    category: "core",
    authType: "api_token",
    description: "Sync sprint issues, create engineering tickets, and transition workflow states.",
    credentialLabel: "Linear Personal API Key",
    credentialPlaceholder: "lin_api_xxxxxxxxxxxxxxxxxxxx",
    guideUrl: "https://linear.app/settings/api",
    guideSteps: [
      "Open Linear → Settings → Security & Access → Personal API keys.",
      "Click 'New API key', label it 'Prompt Master Agents', and copy the lin_api_... key.",
      "Paste it below to auto-discover Linear issue tools.",
    ],
    defaultTools: [
      { name: "linear.list_issues", description: "Read sprint issues, priorities, and assignees", riskLevel: "low" },
      { name: "linear.create_issue", description: "Create a new Linear issue", riskLevel: "medium" },
      { name: "linear.update_status", description: "Transition issue workflow state", riskLevel: "low" },
      { name: "linear.delete_issue", description: "Permanently delete a Linear issue", riskLevel: "high" },
    ],
    defaultScopeMatrix: {
      "linear.list_issues": "allow",
      "linear.create_issue": "hold",
      "linear.update_status": "allow",
      "linear.delete_issue": "deny",
    },
  },
  {
    slug: "jira",
    name: "Jira Cloud",
    category: "core",
    authType: "api_token",
    description: "Read backlog tickets, transition Jira stories, and attach PR evidence links.",
    credentialLabel: "Jira Site URL | Email | API Token",
    credentialPlaceholder: "https://org.atlassian.net|alex@org.com|ATATT3x...",
    guideUrl: "https://id.atlassian.com/manage-profile/security/api-tokens",
    guideSteps: [
      "Visit Atlassian Account → Security → API tokens → Create API token.",
      "Format as https://your-site.atlassian.net|email@company.com|YOUR_TOKEN (or paste just the token).",
      "Assign read/transition scopes to Engineering and QA agents.",
    ],
    defaultTools: [
      { name: "jira.search_issues", description: "Search Jira issues with JQL", riskLevel: "low" },
      { name: "jira.create_issue", description: "Create a Jira bug or story ticket", riskLevel: "medium" },
      { name: "jira.transition_issue", description: "Move ticket to In Review / Done", riskLevel: "medium" },
    ],
    defaultScopeMatrix: {
      "jira.search_issues": "allow",
      "jira.create_issue": "hold",
      "jira.transition_issue": "allow",
    },
  },
  {
    slug: "figma",
    name: "Figma",
    category: "core",
    authType: "api_token",
    description: "Read Figma file nodes, design tokens, spacing specs, and component hierarchies.",
    credentialLabel: "Figma Personal Access Token",
    credentialPlaceholder: "figd_xxxxxxxxxxxxxxxxxxxx",
    guideUrl: "https://www.figma.com/developers/api#access-tokens",
    guideSteps: [
      "Open Figma → Account Settings → Personal access tokens.",
      "Generate a read-only token with File content (read) scope.",
      "Paste the figd_... token below so Frontend agents can inspect specs directly.",
    ],
    defaultTools: [
      { name: "figma.get_file", description: "Read Figma file nodes, frames, and layout specs", riskLevel: "low" },
      { name: "figma.get_tokens", description: "Extract colors, typography, and design tokens", riskLevel: "low" },
      { name: "figma.post_comment", description: "Post implementation feedback on a Figma frame", riskLevel: "medium" },
    ],
    defaultScopeMatrix: {
      "figma.get_file": "allow",
      "figma.get_tokens": "allow",
      "figma.post_comment": "hold",
    },
  },
  {
    slug: "slack",
    name: "Slack",
    category: "devops_qa",
    authType: "oauth2",
    description: "Send engineering standups, deployment summaries, and QA blocker alerts to Slack.",
    credentialLabel: "Slack Bot Token (xoxb-...) or Webhook URL",
    credentialPlaceholder: "xoxb-1234567890-xxxxxxxxxxxx",
    guideUrl: "https://api.slack.com/apps",
    guideSteps: [
      "Open api.slack.com/apps → Create New App → OAuth & Permissions.",
      "Add chat:write and channels:read scopes, then install to workspace.",
      "Copy the Bot User OAuth Token (xoxb-...) and paste it below.",
    ],
    defaultTools: [
      { name: "slack.post_message", description: "Post status notifications to approved channels", riskLevel: "low" },
      { name: "slack.read_thread", description: "Read incident thread context", riskLevel: "low" },
      { name: "slack.broadcast_channel", description: "Send @channel urgent alert", riskLevel: "high" },
    ],
    defaultScopeMatrix: {
      "slack.post_message": "allow",
      "slack.read_thread": "allow",
      "slack.broadcast_channel": "hold",
    },
  },
  {
    slug: "sentry",
    name: "Sentry",
    category: "devops_qa",
    authType: "api_token",
    description: "Fetch live production stack traces, breadcrumbs, and release regressions for QA & fixes.",
    credentialLabel: "Sentry Auth Token",
    credentialPlaceholder: "sntrys_xxxxxxxxxxxxxxxxxxxx",
    guideUrl: "https://sentry.io/settings/account/api/auth-tokens/",
    guideSteps: [
      "Open Sentry → Settings → Account → Auth Tokens → Create New Token.",
      "Grant project:read and event:read scopes.",
      "Paste the token below so agents can pull real stack traces when fixing bugs.",
    ],
    defaultTools: [
      { name: "sentry.list_issues", description: "List unresolved production errors", riskLevel: "low" },
      { name: "sentry.get_stacktrace", description: "Fetch full stack trace & breadcrumbs", riskLevel: "low" },
      { name: "sentry.resolve_issue", description: "Mark a Sentry issue resolved", riskLevel: "medium" },
    ],
    defaultScopeMatrix: {
      "sentry.list_issues": "allow",
      "sentry.get_stacktrace": "allow",
      "sentry.resolve_issue": "hold",
    },
  },
  {
    slug: "vercel",
    name: "Vercel",
    category: "devops_qa",
    authType: "api_token",
    description: "Check preview deployment URLs, build logs, and environment health for PRs.",
    credentialLabel: "Vercel Access Token",
    credentialPlaceholder: "vcp_xxxxxxxxxxxxxxxxxxxx",
    guideUrl: "https://vercel.com/account/tokens",
    guideSteps: [
      "Open Vercel Dashboard → Account Settings → Tokens → Create.",
      "Scope the token to your team and copy it immediately.",
      "Paste it below to allow QA agents to inspect preview builds.",
    ],
    defaultTools: [
      { name: "vercel.list_deployments", description: "Inspect preview deployment status & URLs", riskLevel: "low" },
      { name: "vercel.get_build_logs", description: "Read failed build logs for quick fixes", riskLevel: "low" },
      { name: "vercel.promote_prod", description: "Promote a deployment to production", riskLevel: "high" },
    ],
    defaultScopeMatrix: {
      "vercel.list_deployments": "allow",
      "vercel.get_build_logs": "allow",
      "vercel.promote_prod": "deny",
    },
  },
  {
    slug: "mysql_readonly",
    name: "MySQL (Read-Only)",
    category: "database",
    authType: "connection_string",
    description: "Strictly read-only schema & SELECT inspector — hard-blocks INSERT, UPDATE, DELETE, DROP, ALTER.",
    credentialLabel: "Read-Only MySQL Connection URI",
    credentialPlaceholder: "mysql://readonly_user:pass@host:3306/app_db",
    guideUrl: "https://dev.mysql.com/doc/refman/8.0/en/creating-accounts.html",
    guideSteps: [
      "Create a dedicated MySQL user with GRANT SELECT ON db.* ONLY.",
      "Paste the mysql:// connection string below — encrypted with AES-256-GCM.",
      "Our deterministic SQL parser hard-blocks all mutations even before hitting the DB.",
    ],
    defaultTools: [
      { name: "mysql_readonly.show_tables", description: "List database tables", riskLevel: "low" },
      { name: "mysql_readonly.describe", description: "Inspect column types and indexes", riskLevel: "low" },
      { name: "mysql_readonly.query", description: "Run read-only SELECT / EXPLAIN query", riskLevel: "medium" },
    ],
    defaultScopeMatrix: {
      "mysql_readonly.show_tables": "allow",
      "mysql_readonly.describe": "allow",
      "mysql_readonly.query": "allow",
    },
  },
  {
    slug: "postgres_readonly",
    name: "PostgreSQL (Read-Only)",
    category: "database",
    authType: "connection_string",
    description: "Strictly read-only Postgres schema & SELECT inspector — hard-blocks all write/DDL queries.",
    credentialLabel: "Read-Only PostgreSQL Connection URI",
    credentialPlaceholder: "postgresql://readonly_user:pass@host:5432/app_db",
    guideUrl: "https://www.postgresql.org/docs/current/role-attributes.html",
    guideSteps: [
      "Create a read-only Postgres role (GRANT USAGE, SELECT ON ALL TABLES).",
      "Paste the postgresql:// connection URI below — encrypted with AES-256-GCM.",
      "All INSERT/UPDATE/DELETE/DROP/ALTER queries are rejected deterministically in code.",
    ],
    defaultTools: [
      { name: "postgres_readonly.list_tables", description: "List schema tables and views", riskLevel: "low" },
      { name: "postgres_readonly.describe", description: "Inspect columns and constraints", riskLevel: "low" },
      { name: "postgres_readonly.query", description: "Run read-only SELECT / EXPLAIN query", riskLevel: "medium" },
    ],
    defaultScopeMatrix: {
      "postgres_readonly.list_tables": "allow",
      "postgres_readonly.describe": "allow",
      "postgres_readonly.query": "allow",
    },
  },
];

export function getCatalogEntry(slug: ConnectorSlug): ConnectorCatalogEntry | undefined {
  return CONNECTOR_CATALOG.find((c) => c.slug === slug);
}

/**
 * STRICT DETERMINISTIC READ-ONLY SQL PARSER
 * Hard-blocks INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE, CREATE, GRANT, REVOKE,
 * EXEC/CALL, INTO OUTFILE, and multi-statement `;` injection at the code level.
 */
const FORBIDDEN_SQL_REGEX =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|MERGE|GRANT|REVOKE|CALL|EXEC|EXECUTE|SET|LOCK|UNLOCK|RENAME|LOAD_FILE|OUTFILE|DUMPFILE|INTO\s+OUTFILE|COPY|VACUUM|REINDEX|ATTACH|DETACH)\b/i;

const ALLOWED_LEADING_SQL_REGEX = /^\s*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i;

export function assertReadOnlySql(rawSql: string): { ok: true; sanitized: string } | { ok: false; reason: string } {
  const withoutComments = rawSql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ")
    .replace(/#[^\r\n]*/g, " ")
    .trim();

  if (!withoutComments) {
    return { ok: false, reason: "Empty SQL query is not permitted." };
  }

  // Strip a single trailing semicolon; block any remaining semicolon (multi-statement injection)
  const stripped = withoutComments.replace(/;\s*$/, "");
  if (stripped.includes(";")) {
    return { ok: false, reason: "Multi-statement SQL queries are hard-blocked by the Read-Only Guard." };
  }

  if (!ALLOWED_LEADING_SQL_REGEX.test(stripped)) {
    return {
      ok: false,
      reason: "Only SELECT, SHOW, DESCRIBE, DESC, and EXPLAIN statements are allowed on Read-Only connectors.",
    };
  }

  const forbiddenMatch = stripped.match(FORBIDDEN_SQL_REGEX);
  if (forbiddenMatch) {
    return {
      ok: false,
      reason: `Mutation/DDL keyword "${forbiddenMatch[1].toUpperCase()}" is hard-blocked on Read-Only database connectors.`,
    };
  }

  return { ok: true, sanitized: stripped };
}

/**
 * Masks sensitive connector secrets/URIs before storing in `masked_preview`.
 */
export function maskConnectorConfig(slug: ConnectorSlug, rawConfig: string): string {
  const trimmed = rawConfig.trim();
  if (!trimmed) return "configured";

  if (slug === "mysql_readonly" || slug === "postgres_readonly") {
    try {
      const u = new URL(trimmed);
      const user = u.username || "readonly";
      const port = u.port ? `:${u.port}` : "";
      const dbPath = u.pathname || "/db";
      return `${u.protocol}//${user}@***${port}${dbPath}`;
    } catch {
      return `${slug === "mysql_readonly" ? "mysql" : "postgresql"}://readonly@***`;
    }
  }

  if (slug === "custom_mcp") {
    try {
      const parsed = JSON.parse(trimmed) as { serverUrl?: string };
      if (parsed.serverUrl) return parsed.serverUrl;
    } catch {
      if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
    }
  }

  if (trimmed.length <= 10) return "••••••••";
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

/**
 * SSRF guard for tenant-supplied network targets (custom MCP servers, database hosts).
 * Rejects loopback / private / link-local / metadata addresses unless the operator explicitly
 * sets ALLOW_PRIVATE_CONNECTOR_TARGETS=true (e.g. self-hosted single-tenant installs).
 */
function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === "::1" || v === "::" || v.startsWith("fe80:") || v.startsWith("fc") || v.startsWith("fd")) return true;
  const mapped = v.startsWith("::ffff:") ? v.slice(7) : v;
  const parts = mapped.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p))) return false;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

export async function assertPublicNetworkTarget(hostname: string): Promise<void> {
  if (process.env.ALLOW_PRIVATE_CONNECTOR_TARGETS === "true") return;
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new Error(`Connector target "${hostname}" resolves to a private/loopback address and is not allowed.`);
  }
  let addresses: { address: string }[];
  try {
    addresses = await dnsLookup(host, { all: true });
  } catch (err) {
    throw new Error(`Could not resolve connector host "${hostname}": ${(err as Error).message}`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new Error(`Connector target "${hostname}" resolves to a private/loopback address and is not allowed.`);
  }
}

const NETWORK_TIMEOUT_MS = 8000;
const MCP_PROTOCOL_VERSION = "2025-06-18";

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string };
};

async function readJsonRpcResponse(res: Response, expectedId: number): Promise<JsonRpcMessage> {
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  if (contentType.includes("text/event-stream")) {
    // Streamable HTTP may answer with an SSE stream; each `data:` line carries one JSON-RPC message.
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw) continue;
      try {
        const msg = JSON.parse(raw) as JsonRpcMessage;
        if (msg.id === expectedId) return msg;
      } catch {
        // skip non-JSON keepalive lines
      }
    }
    throw new Error("MCP server SSE response did not contain a JSON-RPC reply for the request.");
  }
  try {
    const parsed = JSON.parse(text) as JsonRpcMessage | JsonRpcMessage[];
    const msg = Array.isArray(parsed) ? parsed.find((m) => m.id === expectedId) : parsed;
    if (!msg) throw new Error("missing reply");
    return msg;
  } catch {
    throw new Error(`MCP server returned a non JSON-RPC body (HTTP ${res.status}, ${contentType || "no content-type"}).`);
  }
}

function classifyToolRisk(name: string): DiscoveredToolJson["riskLevel"] {
  if (/delete|drop|write|create|pay|charge|deploy|mutate|remove|destroy|exec/i.test(name)) return "high";
  if (/update|post|send|edit|set|patch|move/i.test(name)) return "medium";
  return "low";
}

/**
 * Performs a real MCP (Streamable HTTP transport) handshake against a remote server:
 * `initialize` -> `notifications/initialized` -> `tools/list` (following `nextCursor` pagination).
 * Throws on any network, HTTP, or JSON-RPC failure — no placeholder tools are ever registered.
 */
export async function discoverRemoteMcpTools(
  serverUrl: string,
  authHeader?: string,
  slugPrefix = "custom"
): Promise<{
  tools: DiscoveredToolJson[];
  liveDiscovered: true;
  latencyMs: number;
  note: string;
}> {
  const started = Date.now();
  const safePrefix = slugPrefix.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 24) || "custom";

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(serverUrl);
  } catch {
    throw new Error("Custom MCP server URL is not a valid URL.");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("Custom MCP server URL must start with https:// or http://");
  }
  await assertPublicNetworkTarget(parsedUrl.hostname);

  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
  };
  if (authHeader?.trim()) {
    const h = authHeader.trim();
    baseHeaders["Authorization"] = /^(Bearer|Basic|Token)\s/i.test(h) ? h : `Bearer ${h}`;
  }

  let sessionId: string | null = null;
  const post = async (body: unknown): Promise<Response> => {
    const headers = { ...baseHeaders };
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
    const res = await fetch(parsedUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    });
    return res;
  };

  try {
    // 1. initialize
    const initRes = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "prompt-master-connector", version: "1.0.0" },
      },
    });
    if (!initRes.ok) {
      throw new Error(`initialize failed with HTTP ${initRes.status}${initRes.status === 401 || initRes.status === 403 ? " (check the auth header)" : ""}.`);
    }
    sessionId = initRes.headers.get("mcp-session-id");
    const initMsg = await readJsonRpcResponse(initRes, 1);
    if (initMsg.error) throw new Error(`initialize error: ${initMsg.error.message ?? "unknown"}`);
    const serverInfo = (initMsg.result as { serverInfo?: { name?: string; version?: string } } | undefined)?.serverInfo;

    // 2. notifications/initialized (fire-and-forget per spec; servers answer 202)
    const notifyRes = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    await notifyRes.body?.cancel().catch(() => {});

    // 3. tools/list with pagination
    const remoteTools: { name: string; description?: string }[] = [];
    let cursor: string | undefined;
    let reqId = 2;
    for (let page = 0; page < 10; page++) {
      const listRes = await post({
        jsonrpc: "2.0",
        id: reqId,
        method: "tools/list",
        params: cursor ? { cursor } : {},
      });
      if (!listRes.ok) throw new Error(`tools/list failed with HTTP ${listRes.status}.`);
      const listMsg = await readJsonRpcResponse(listRes, reqId);
      if (listMsg.error) throw new Error(`tools/list error: ${listMsg.error.message ?? "unknown"}`);
      const result = listMsg.result as { tools?: { name: string; description?: string }[]; nextCursor?: string } | undefined;
      if (!result || !Array.isArray(result.tools)) throw new Error("tools/list reply did not include a tools array.");
      remoteTools.push(...result.tools.filter((t) => typeof t?.name === "string"));
      cursor = result.nextCursor || undefined;
      reqId += 1;
      if (!cursor) break;
    }

    const tools = remoteTools.slice(0, 100).map((t) => ({
      name: `mcp.${safePrefix}.${t.name}`,
      description: (t.description || `Remote MCP tool ${t.name}`).slice(0, 500),
      riskLevel: classifyToolRisk(t.name),
    }));

    return {
      tools,
      liveDiscovered: true,
      latencyMs: Date.now() - started,
      note: `Discovered ${remoteTools.length} live tool(s) via MCP tools/list${serverInfo?.name ? ` from ${serverInfo.name}${serverInfo.version ? ` ${serverInfo.version}` : ""}` : ""}.`,
    };
  } catch (err) {
    const e = err as Error;
    const reason = e.name === "TimeoutError" || e.name === "AbortError" ? `timed out after ${NETWORK_TIMEOUT_MS}ms` : e.message;
    throw new Error(`MCP discovery against ${parsedUrl.host} failed: ${reason}`);
  }
}

export interface ConnectorTestResult {
  ok: boolean;
  latencyMs: number;
  status: "connected" | "error";
  detail: string;
}

async function httpCheck(
  started: number,
  label: string,
  url: string,
  init: RequestInit,
  validate: (res: Response) => Promise<string | { error: string }>
): Promise<ConnectorTestResult> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) });
    const verdict = await validate(res);
    if (typeof verdict === "string") {
      return { ok: true, latencyMs: Date.now() - started, status: "connected", detail: verdict };
    }
    return { ok: false, latencyMs: Date.now() - started, status: "error", detail: `${label}: ${verdict.error}` };
  } catch (err) {
    const e = err as Error;
    const reason = e.name === "TimeoutError" || e.name === "AbortError" ? `request timed out after ${NETWORK_TIMEOUT_MS}ms` : e.message;
    return { ok: false, latencyMs: Date.now() - started, status: "error", detail: `${label}: ${reason}` };
  }
}

async function httpErrorDetail(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  let msg = body.slice(0, 160);
  try {
    const j = JSON.parse(body) as { message?: string; error?: string | { message?: string }; errors?: { message?: string }[] };
    msg =
      j.message ||
      (typeof j.error === "string" ? j.error : j.error?.message) ||
      j.errors?.[0]?.message ||
      msg;
  } catch {
    // not JSON
  }
  return `HTTP ${res.status}${msg ? ` — ${msg}` : ""}`;
}

async function testMysqlReadonly(started: number, uri: string): Promise<ConnectorTestResult> {
  let host = "";
  try {
    host = new URL(uri).hostname;
  } catch {
    return { ok: false, latencyMs: Date.now() - started, status: "error", detail: "Invalid MySQL connection URI." };
  }
  try {
    await assertPublicNetworkTarget(host);
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, status: "error", detail: (err as Error).message };
  }

  let conn: mysql.Connection | null = null;
  try {
    conn = await mysql.createConnection({ uri, connectTimeout: NETWORK_TIMEOUT_MS, multipleStatements: false });
    await conn.query("SELECT 1");
    let grantWarning = "";
    try {
      const [rows] = await conn.query("SHOW GRANTS FOR CURRENT_USER()");
      const grants = (rows as Record<string, string>[]).map((r) => Object.values(r)[0] ?? "").join(" ");
      if (/\b(ALL PRIVILEGES|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/i.test(grants)) {
        grantWarning = " WARNING: this MySQL user has write/DDL grants — use a SELECT-only user.";
      }
    } catch {
      grantWarning = " (Could not read grants for CURRENT_USER.)";
    }
    return {
      ok: true,
      latencyMs: Date.now() - started,
      status: "connected",
      detail: `Live MySQL connection verified (SELECT 1 succeeded on ${host}).${grantWarning}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      status: "error",
      detail: `MySQL connection failed: ${(err as Error).message.slice(0, 200)}`,
    };
  } finally {
    await conn?.end().catch(() => {});
  }
}

/**
 * Live validation for built-in and custom MCP connectors.
 * Every branch performs a real authenticated call against the provider; there are no
 * offline / "format looks ok" success paths.
 */
export async function testConnectorConnection(slug: ConnectorSlug, rawConfig: string): Promise<ConnectorTestResult> {
  const started = Date.now();
  const trimmed = rawConfig.trim();
  const fail = (detail: string): ConnectorTestResult => ({
    ok: false,
    latencyMs: Date.now() - started,
    status: "error",
    detail,
  });

  if (!trimmed) return fail("No credential configured for this connector.");

  switch (slug) {
    case "mysql_readonly": {
      if (!/^mysql2?:\/\//i.test(trimmed)) return fail("Invalid connection URI. Expected mysql://user:pass@host:3306/db");
      return testMysqlReadonly(started, trimmed.replace(/^mysql2:/i, "mysql:"));
    }

    case "postgres_readonly": {
      if (!/^postgres(ql)?:\/\//i.test(trimmed)) return fail("Invalid connection URI. Expected postgresql://user:pass@host:5432/db");
      return fail(
        "PostgreSQL connectors are not supported on this server yet: no PostgreSQL driver (pg) is installed, so the connection cannot be verified."
      );
    }

    case "custom_mcp": {
      let serverUrl = trimmed;
      let authHeader: string | undefined;
      try {
        const parsed = JSON.parse(trimmed) as { serverUrl?: string; authHeader?: string };
        if (parsed.serverUrl) serverUrl = parsed.serverUrl;
        if (parsed.authHeader) authHeader = parsed.authHeader;
      } catch {
        // plain URL
      }
      try {
        const discovery = await discoverRemoteMcpTools(serverUrl, authHeader);
        return { ok: true, latencyMs: discovery.latencyMs, status: "connected", detail: discovery.note };
      } catch (err) {
        return fail((err as Error).message);
      }
    }

    case "github":
      return httpCheck(
        started,
        "GitHub",
        "https://api.github.com/user",
        {
          headers: {
            Authorization: `Bearer ${trimmed}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "prompt-master-connector",
            "X-GitHub-Api-Version": "2022-11-28",
          },
        },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const me = (await res.json()) as { login?: string };
          return `Live GitHub API verified (authenticated as ${me.login ?? "unknown"}).`;
        }
      );

    case "discord":
      return httpCheck(
        started,
        "Discord",
        "https://discord.com/api/v10/users/@me",
        { headers: { Authorization: `Bot ${trimmed.replace(/^Bot\s+/i, "")}` } },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const me = (await res.json()) as { username?: string; bot?: boolean };
          if (!me.bot) return { error: "token is valid but does not belong to a bot user." };
          return `Live Discord API verified (bot ${me.username ?? "unknown"}).`;
        }
      );

    case "linear":
      return httpCheck(
        started,
        "Linear",
        "https://api.linear.app/graphql",
        {
          method: "POST",
          headers: {
            Authorization: trimmed.startsWith("lin_api_") ? trimmed : `Bearer ${trimmed.replace(/^Bearer\s+/i, "")}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query: "{ viewer { id name email } }" }),
        },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const body = (await res.json()) as { data?: { viewer?: { name?: string } }; errors?: { message?: string }[] };
          if (body.errors?.length || !body.data?.viewer) {
            return { error: body.errors?.[0]?.message ?? "viewer query returned no data." };
          }
          return `Live Linear GraphQL API verified (viewer ${body.data.viewer.name ?? "unknown"}).`;
        }
      );

    case "jira": {
      const parts = trimmed.split("|").map((p) => p.trim());
      if (parts.length !== 3 || !parts.every(Boolean)) {
        return fail("Jira credentials must be formatted as https://your-site.atlassian.net|email@company.com|API_TOKEN");
      }
      const [site, email, token] = parts;
      let siteUrl: URL;
      try {
        siteUrl = new URL(site);
      } catch {
        return fail("Jira site URL is invalid.");
      }
      if (siteUrl.protocol !== "https:") return fail("Jira site URL must use https://");
      try {
        await assertPublicNetworkTarget(siteUrl.hostname);
      } catch (err) {
        return fail((err as Error).message);
      }
      return httpCheck(
        started,
        "Jira",
        `${siteUrl.origin}/rest/api/3/myself`,
        {
          headers: {
            Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`,
            Accept: "application/json",
          },
          redirect: "error",
        },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const me = (await res.json()) as { displayName?: string };
          return `Live Jira Cloud API verified (authenticated as ${me.displayName ?? email}).`;
        }
      );
    }

    case "figma":
      return httpCheck(
        started,
        "Figma",
        "https://api.figma.com/v1/me",
        { headers: { "X-Figma-Token": trimmed } },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const me = (await res.json()) as { handle?: string; email?: string };
          return `Live Figma REST API verified (user ${me.handle ?? me.email ?? "unknown"}).`;
        }
      );

    case "slack": {
      if (/^https:\/\/hooks\.slack\.com\//i.test(trimmed)) {
        // Posting an empty payload is rejected with `no_text` (HTTP 400) by a valid webhook without
        // sending any message; revoked/unknown webhooks answer 403/404 (`invalid_token`/`no_service`).
        return httpCheck(
          started,
          "Slack webhook",
          trimmed,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", redirect: "error" },
          async (res) => {
            const text = (await res.text().catch(() => "")).trim();
            if (res.status === 400 && /no_text|missing_text/i.test(text)) return "Live Slack incoming webhook verified.";
            return { error: `HTTP ${res.status}${text ? ` — ${text.slice(0, 120)}` : ""}` };
          }
        );
      }
      return httpCheck(
        started,
        "Slack",
        "https://slack.com/api/auth.test",
        { method: "POST", headers: { Authorization: `Bearer ${trimmed.replace(/^Bearer\s+/i, "")}` } },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const body = (await res.json()) as { ok?: boolean; error?: string; team?: string; user?: string };
          if (!body.ok) return { error: body.error ?? "auth.test returned ok=false" };
          return `Live Slack API verified (${body.user ?? "bot"} @ ${body.team ?? "workspace"}).`;
        }
      );
    }

    case "sentry": {
      // Accepts either a bare token (sentry.io) or `https://self-hosted-sentry.example.com|TOKEN`.
      let base = "https://sentry.io";
      let token = trimmed;
      if (trimmed.includes("|")) {
        const [b, t] = trimmed.split("|").map((p) => p.trim());
        try {
          const u = new URL(b);
          if (u.protocol !== "https:") return fail("Sentry base URL must use https://");
          await assertPublicNetworkTarget(u.hostname);
          base = u.origin;
        } catch (err) {
          return fail(err instanceof TypeError ? "Sentry base URL is invalid." : (err as Error).message);
        }
        token = t ?? "";
      }
      if (!token) return fail("Sentry auth token is missing.");
      return httpCheck(
        started,
        "Sentry",
        `${base}/api/0/organizations/`,
        { headers: { Authorization: `Bearer ${token}` }, redirect: "error" },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const orgs = (await res.json()) as { slug?: string }[];
          return `Live Sentry API verified (${Array.isArray(orgs) ? orgs.length : 0} organization(s) visible).`;
        }
      );
    }

    case "vercel":
      return httpCheck(
        started,
        "Vercel",
        "https://api.vercel.com/v2/user",
        { headers: { Authorization: `Bearer ${trimmed}` } },
        async (res) => {
          if (!res.ok) return { error: await httpErrorDetail(res) };
          const body = (await res.json()) as { user?: { username?: string } };
          return `Live Vercel API verified (user ${body.user?.username ?? "unknown"}).`;
        }
      );

    default:
      return fail(`No live verification is implemented for connector type "${slug}".`);
  }
}

/**
 * ZERO-SECRET SANDBOX MANIFEST BUILDER
 * Returns only permitted connector metadata, allowed tools, and the local proxy bridge path.
 * Raw tokens, API keys, and DB connection strings NEVER enter prompts or sandbox containers.
 */
export interface SandboxConnectorManifest {
  bridgeEndpoint: string;
  generatedAt: string;
  connectors: {
    connectorId: string;
    slug: ConnectorSlug;
    name: string;
    allowedTools: { name: string; description: string; policy: ScopeDecision }[];
  }[];
}

export async function buildAgentConnectorManifest(
  workspaceId: string,
  agentId: string
): Promise<SandboxConnectorManifest> {
  const tenant = withWorkspaceScope(workspaceId);
  const [connectors, perms] = await Promise.all([
    tenant.mcpConnectors.list(),
    tenant.agentConnectorPermissions.list({ agentId }),
  ]);

  const activeMap = new Map(connectors.filter((c) => c.status === "connected").map((c) => [c.id, c]));
  const permitted: SandboxConnectorManifest["connectors"] = [];

  for (const p of perms) {
    if (!p.enabled) continue;
    const conn = activeMap.get(p.connectorId);
    if (!conn) continue;

    const allowedTools = conn.discoveredToolsJson
      .filter((t) => p.allowedScopesJson.includes(t.name) && conn.scopeMatrixJson[t.name] !== "deny")
      .map((t) => ({
        name: t.name,
        description: t.description,
        policy: conn.scopeMatrixJson[t.name] ?? ("hold" as ScopeDecision),
      }));

    if (allowedTools.length > 0) {
      permitted.push({
        connectorId: conn.id,
        slug: conn.slug,
        name: conn.name,
        allowedTools,
      });
    }
  }

  return {
    bridgeEndpoint: "/api/connectors/bridge",
    generatedAt: new Date().toISOString(),
    connectors: permitted,
  };
}
