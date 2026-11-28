import crypto from "crypto";
import { assertReadOnlySql } from "./connectors";
import { notifyAgentAutoPaused } from "./discord-notifier";
import { withWorkspaceScope } from "./tenant-db";
import type { ConnectorSlug } from "./schema";

/**
 * DETERMINISTIC POLICY ENGINE (Phase 0)
 * 100% pure TypeScript + deterministic MySQL state checks — NEVER invokes an LLM.
 *
 * Checks in order:
 * 1. Workspace Emergency Off (`company_paused`), Department `paused`, Agent `status`.
 * 2. Firewall tool rules (`tools_deny` -> deny, `tools_hold` -> hold, `tools_allow` -> allow) & `domain_allowlist`.
 * 3. Per-run (`steps_per_run`, `tokens_per_run`), hourly (`runs_per_hour`), and daily token caps.
 * 4. Auto-pause trigger: 3 policy denials for the same agent within 1 hour sets `agents.status = 'stopped'`
 *    and inserts a critical alert + immutable audit log entry.
 */

export interface ToolCallEvaluationResult {
  decision: "allow" | "hold" | "deny";
  reasonCode:
    | "ALLOW"
    | "HOLD_APPROVAL_REQUIRED"
    | "DENY_COMPANY_PAUSED"
    | "DENY_DEPARTMENT_PAUSED"
    | "DENY_AGENT_STOPPED"
    | "DENY_TOOL_BLOCKED"
    | "DENY_TOOL_NOT_ALLOWLISTED"
    | "DENY_DOMAIN_BLOCKED"
    | "DENY_TOKENS_PER_RUN_EXCEEDED"
    | "DENY_STEPS_PER_RUN_EXCEEDED"
    | "DENY_DAILY_TOKEN_CAP_EXCEEDED"
    | "DENY_HOURLY_RATE_LIMIT"
    | "DENY_CONNECTOR_DISCONNECTED"
    | "DENY_CONNECTOR_NOT_ASSIGNED"
    | "DENY_CONNECTOR_SCOPE_DENIED"
    | "DENY_SQL_MUTATION_BLOCKED";
  message: string;
  autoPausedAgent: boolean;
  denialsInLastHour: number;
  approvalId?: string;
}

const CONNECTOR_PREFIXES: ConnectorSlug[] = [
  "github",
  "discord",
  "linear",
  "jira",
  "figma",
  "slack",
  "sentry",
  "vercel",
  "mysql_readonly",
  "postgres_readonly",
  "custom_mcp",
];

const SECRET_PATTERNS: RegExp[] = [
  /sk-ant-[a-zA-Z0-9_-]{12,}/g,
  /sk-proj-[a-zA-Z0-9_-]{12,}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /ghp_[a-zA-Z0-9]{20,}/g,
  /gh[ousr]_[a-zA-Z0-9]{20,}/g,
  /github_pat_[a-zA-Z0-9_]{20,}/g,
  /xox[abposr]-[a-zA-Z0-9-]{10,}/g,
  /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/g,
  /lin_(api|oauth)_[a-zA-Z0-9]{20,}/g,
  /figd_[a-zA-Z0-9_-]{20,}/g,
  /sntrys_[a-zA-Z0-9_=-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /\b[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,38}\b/g, // Discord bot tokens
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(mysql2?|postgres(ql)?):\/\/[^\s:@/]+:[^\s@/]+@/gi, // credentials embedded in DB URIs
];

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, "[REDACTED_SECRET]"), text);
}

function extractHostname(urlOrHost: unknown): string | null {
  if (typeof urlOrHost !== "string" || !urlOrHost.trim()) return null;
  try {
    const parsed = new URL(urlOrHost.includes("://") ? urlOrHost : `https://${urlOrHost}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export async function evaluateToolCall(
  workspaceId: string,
  agentId: string,
  toolName: string,
  args: Record<string, unknown> = {},
  estimatedTokens = 0
): Promise<ToolCallEvaluationResult> {
  const tenant = withWorkspaceScope(workspaceId);
  const [ws, agent] = await Promise.all([tenant.workspace.get(), tenant.agents.getById(agentId)]);

  if (!ws) {
    return {
      decision: "deny",
      reasonCode: "DENY_COMPANY_PAUSED",
      message: "Workspace not found.",
      autoPausedAgent: false,
      denialsInLastHour: 0,
    };
  }

  if (!agent) {
    return {
      decision: "deny",
      reasonCode: "DENY_AGENT_STOPPED",
      message: `Agent "${agentId}" not found in workspace.`,
      autoPausedAgent: false,
      denialsInLastHour: 0,
    };
  }

  const [dept, policy] = await Promise.all([
    tenant.departments.getById(agent.departmentId),
    tenant.firewallPolicies.getByAgent(agentId),
  ]);

  const recordDenialAndCheckAutoPause = async (
    reasonCode: ToolCallEvaluationResult["reasonCode"],
    message: string
  ): Promise<ToolCallEvaluationResult> => {
    const oneHourAgo = new Date(Date.now() - 3_600_000);
    await tenant.auditLogs.insert({
      actor: agent.name,
      action: `POLICY_DENY:${reasonCode}`,
      target: `${agentId}:${toolName}`,
      metadata: { agentId, toolName, reasonCode, estimatedTokens },
    });

    const recentDenials = (
      await tenant.auditLogs.list({ since: oneHourAgo, actionPrefix: "POLICY_DENY:" })
    ).filter((entry) => entry.target.startsWith(`${agentId}:`));

    const count = recentDenials.length;
    let autoPausedAgent = false;

    if (count >= 3 && agent.status !== "stopped") {
      await tenant.agents.update(agentId, { status: "stopped" });
      await tenant.alerts.insert({
        agentId,
        severity: "critical",
        category: "security",
        title: `Auto-paused ${agent.name} after ${count} policy denials in 1 hour`,
        description: `Deterministic Firewall halted ${agent.name} following repeated blocked tool calls (latest: ${toolName} — ${reasonCode}).`,
        resolved: false,
      });
      await tenant.auditLogs.insert({
        actor: "Deterministic Policy Engine",
        action: "AGENT_AUTO_PAUSED_3_DENIALS",
        target: agent.name,
        metadata: { agentId, denialsInLastHour: count, lastReason: reasonCode },
      });
      await notifyAgentAutoPaused({
        workspaceId,
        agentName: agent.name,
        denialsInLastHour: count,
        lastTool: toolName,
        reasonCode,
      }).catch(() => {});
      autoPausedAgent = true;
    }

    return {
      decision: "deny",
      reasonCode,
      message,
      autoPausedAgent,
      denialsInLastHour: count,
    };
  };

  // 1. Kill Switches: Workspace Emergency Off -> Department Paused -> Agent Stopped
  if (ws.companyPaused) {
    return recordDenialAndCheckAutoPause(
      "DENY_COMPANY_PAUSED",
      "Company Emergency Off is active. All tool calls are halted."
    );
  }
  if (dept?.paused) {
    return recordDenialAndCheckAutoPause(
      "DENY_DEPARTMENT_PAUSED",
      `Department "${dept.name}" is paused.`
    );
  }
  if (agent.status === "stopped") {
    return recordDenialAndCheckAutoPause(
      "DENY_AGENT_STOPPED",
      `Agent "${agent.name}" is stopped and cannot execute tools.`
    );
  }

  // 1b. Deterministic Enterprise Connector & Universal MCP Firewall Check
  const isMcpTool = toolName.startsWith("mcp.");
  const matchedPrefix = CONNECTOR_PREFIXES.find((p) => toolName.startsWith(`${p}.`));
  if (isMcpTool || matchedPrefix) {
    // Hard-block SQL mutations on Read-Only database connectors at code level
    if (matchedPrefix === "mysql_readonly" || matchedPrefix === "postgres_readonly") {
      const rawSql = typeof args.sql === "string" ? args.sql : typeof args.query === "string" ? args.query : "";
      if (rawSql) {
        const sqlCheck = assertReadOnlySql(rawSql);
        if (!sqlCheck.ok) {
          return recordDenialAndCheckAutoPause("DENY_SQL_MUTATION_BLOCKED", sqlCheck.reason);
        }
      }
    }

    const allConnectors = await tenant.mcpConnectors.list();
    const connector = isMcpTool
      ? allConnectors.find((c) => c.discoveredToolsJson.some((t) => t.name === toolName))
      : allConnectors.find((c) => c.slug === matchedPrefix);

    if (!connector || connector.status !== "connected") {
      return recordDenialAndCheckAutoPause(
        "DENY_CONNECTOR_DISCONNECTED",
        `Connector for tool "${toolName}" is not connected in this workspace.`
      );
    }

    const agentPerm = await tenant.agentConnectorPermissions.getForAgentConnector(agentId, connector.id);
    if (!agentPerm || !agentPerm.enabled || !agentPerm.allowedScopesJson.includes(toolName)) {
      return recordDenialAndCheckAutoPause(
        "DENY_CONNECTOR_NOT_ASSIGNED",
        `Agent "${agent.name}" does not have permission for connector scope "${toolName}".`
      );
    }

    const scopeDecision = connector.scopeMatrixJson[toolName] ?? "deny";
    if (scopeDecision === "deny") {
      return recordDenialAndCheckAutoPause(
        "DENY_CONNECTOR_SCOPE_DENIED",
        `Connector scope "${toolName}" is set to DENY in ${connector.name}'s Scope Matrix.`
      );
    }

    if (scopeDecision === "hold") {
      const toolMeta = connector.discoveredToolsJson.find((t) => t.name === toolName);
      const risk = toolMeta?.riskLevel === "high" ? "red" : "yellow";
      const approvalId = `appr-${crypto.randomBytes(4).toString("hex")}`;
      await tenant.approvals.create({
        id: approvalId,
        agentId,
        departmentId: agent.departmentId,
        risk,
        status: "pending",
        title: `${connector.name}: ${toolName}`,
        payload: {
          what: `Execute connector tool "${toolName}" on ${connector.name}`,
          why: toolMeta?.description ?? "Requested by autonomous agent during task execution.",
          benefit: "Allows the agent to complete its external integration step safely.",
          riskDetail: `Scope "${toolName}" is set to HOLD in ${connector.name}'s Scope Matrix.`,
          cost: "$0.00 (API tool call)",
        },
        source: {
          channel: "Dashboard",
          system: "OAuth Scope",
          reference: `${connector.slug}:${toolName}`,
          evidence: [`connector:${connector.id}`, `scope:${toolName}`],
        },
        twoFactorVerified: false,
        expiresAt: new Date(Date.now() + 24 * 3_600_000),
      });
      await tenant.auditLogs.insert({
        actor: agent.name,
        action: "POLICY_HOLD:CONNECTOR_APPROVAL_REQUIRED",
        target: `${connector.name}:${toolName}`,
        metadata: { agentId, connectorId: connector.id, toolName, approvalId, risk },
      });
      return {
        decision: "hold",
        reasonCode: "HOLD_APPROVAL_REQUIRED",
        message: `Connector tool "${toolName}" requires owner approval (${risk.toUpperCase()} card ${approvalId}).`,
        autoPausedAgent: false,
        denialsInLastHour: 0,
        approvalId,
      };
    }

    await tenant.auditLogs.insert({
      actor: agent.name,
      action: "POLICY_ALLOW:CONNECTOR_TOOL",
      target: `${connector.name}:${toolName}`,
      metadata: { agentId, connectorId: connector.id, toolName },
    });
    return {
      decision: "allow",
      reasonCode: "ALLOW",
      message: `Connector tool "${toolName}" permitted for ${agent.name}.`,
      autoPausedAgent: false,
      denialsInLastHour: 0,
    };
  }

  // 2. Firewall Tool Allow / Hold / Deny & Domain Allowlist
  if (policy) {
    if (policy.toolsDeny.includes(toolName)) {
      return recordDenialAndCheckAutoPause(
        "DENY_TOOL_BLOCKED",
        `Tool "${toolName}" is explicitly denied by ${agent.name}'s firewall policy.`
      );
    }

    if (policy.toolsHold.includes(toolName)) {
      await tenant.auditLogs.insert({
        actor: agent.name,
        action: "POLICY_HOLD:APPROVAL_REQUIRED",
        target: `${agentId}:${toolName}`,
        metadata: { agentId, toolName, estimatedTokens },
      });
      return {
        decision: "hold",
        reasonCode: "HOLD_APPROVAL_REQUIRED",
        message: `Tool "${toolName}" requires human approval before execution.`,
        autoPausedAgent: false,
        denialsInLastHour: 0,
      };
    }

    if (policy.toolsAllow.length > 0 && !policy.toolsAllow.includes(toolName)) {
      return recordDenialAndCheckAutoPause(
        "DENY_TOOL_NOT_ALLOWLISTED",
        `Tool "${toolName}" is not in ${agent.name}'s allowed tool list.`
      );
    }

    const host = extractHostname(args.url ?? args.domain ?? args.endpoint);
    if (host && policy.domainAllowlist.length > 0) {
      const allowedHost = policy.domainAllowlist.some(
        (d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`)
      );
      if (!allowedHost) {
        return recordDenialAndCheckAutoPause(
          "DENY_DOMAIN_BLOCKED",
          `Domain "${host}" is outside ${agent.name}'s firewall domainAllowlist.`
        );
      }
    }

    // 3. Per-Run Steps & Tokens Caps
    const currentStep = typeof args.stepNumber === "number" ? args.stepNumber : 1;
    if (currentStep > policy.stepsPerRun) {
      return recordDenialAndCheckAutoPause(
        "DENY_STEPS_PER_RUN_EXCEEDED",
        `Step ${currentStep} exceeds steps_per_run cap (${policy.stepsPerRun}).`
      );
    }

    if (estimatedTokens > policy.tokensPerRun) {
      return recordDenialAndCheckAutoPause(
        "DENY_TOKENS_PER_RUN_EXCEEDED",
        `Estimated ${estimatedTokens.toLocaleString()} tokens exceeds tokens_per_run cap (${policy.tokensPerRun.toLocaleString()}).`
      );
    }

    // Hourly Run Rate Cap
    const oneHourAgo = new Date(Date.now() - 3_600_000);
    const recentUsage = await tenant.usageLogs.list({ since: oneHourAgo });
    const agentRunsThisHour = recentUsage.filter((u) => u.agentId === agentId).length;
    if (agentRunsThisHour >= policy.runsPerHour) {
      return recordDenialAndCheckAutoPause(
        "DENY_HOURLY_RATE_LIMIT",
        `Agent "${agent.name}" hit runs_per_hour limit (${policy.runsPerHour}).`
      );
    }
  }

  // Daily Token Cap (Agent + Workspace)
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const todayLogs = await tenant.usageLogs.list({ since: startOfDay });
  const agentTodayTokens = todayLogs
    .filter((u) => u.agentId === agentId)
    .reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0);

  if (agentTodayTokens + estimatedTokens > agent.dailyTokenLimit) {
    return recordDenialAndCheckAutoPause(
      "DENY_DAILY_TOKEN_CAP_EXCEEDED",
      `Agent "${agent.name}" exceeded daily token limit (${agent.dailyTokenLimit.toLocaleString()}).`
    );
  }

  return {
    decision: "allow",
    reasonCode: "ALLOW",
    message: "Tool call approved by deterministic firewall.",
    autoPausedAgent: false,
    denialsInLastHour: 0,
  };
}
