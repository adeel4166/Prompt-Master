import { decryptSecret } from "./crypto";
import { withWorkspaceScope } from "./tenant-db";
import type { ApprovalRisk } from "@/lib/types";

const DISCORD_API_BASE = "https://discord.com/api/v10";

interface DiscordEmbedPayload {
  title: string;
  description: string;
  color: number;
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
  timestamp?: string;
}

interface DiscordMessageBody {
  content?: string;
  embeds: DiscordEmbedPayload[];
  components?: {
    type: 1;
    components: {
      type: 2;
      style: 1 | 2 | 3 | 4 | 5;
      label: string;
      custom_id?: string;
      url?: string;
    }[];
  }[];
}

function getAppBaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (!url) throw new Error("NEXT_PUBLIC_APP_URL is not configured; cannot build dashboard links for Discord.");
  return url;
}

function riskColor(risk: ApprovalRisk): number {
  if (risk === "red") return 0xe11d48;
  if (risk === "yellow") return 0xf59e0b;
  return 0x10b981;
}

type DiscordTarget = { token: string; channelId: string } | { skip: string } | { error: string };

/**
 * Resolves the workspace's own bot token (decrypted from `discord_connections`) and target channel.
 * Never falls back to any process-level Discord token.
 */
async function resolveBotTokenAndChannel(
  workspaceId: string,
  channelKey: "approvalsChannelId" | "updatesChannelId" | "jarvisChannelId"
): Promise<DiscordTarget> {
  const tenant = withWorkspaceScope(workspaceId);
  const conn = await tenant.discordConnections.get();
  if (!conn || !conn.connected) return { skip: "Discord is not connected for this workspace." };

  const channelId = conn[channelKey];
  if (!channelId) return { skip: `No Discord channel configured for ${channelKey}.` };
  if (!conn.encryptedBotToken) return { error: "Discord connection has no bot token stored." };

  try {
    const token = decryptSecret(conn.encryptedBotToken, workspaceId).trim();
    if (!token) return { error: "Stored Discord bot token is empty." };
    return { token, channelId };
  } catch (err) {
    return { error: `Stored Discord bot token could not be decrypted: ${(err as Error).message}` };
  }
}

export interface DiscordDeliveryResult {
  delivered: boolean;
  skipped?: string;
  error?: string;
}

async function postToDiscordChannel(
  workspaceId: string,
  channelKey: "approvalsChannelId" | "updatesChannelId" | "jarvisChannelId",
  body: DiscordMessageBody
): Promise<DiscordDeliveryResult> {
  const target = await resolveBotTokenAndChannel(workspaceId, channelKey);
  if ("skip" in target) return { delivered: false, skipped: target.skip };
  if ("error" in target) {
    console.error(`[discord-notifier] workspace ${workspaceId.slice(0, 8)}: ${target.error}`);
    return { delivered: false, error: target.error };
  }

  try {
    const res = await fetch(`${DISCORD_API_BASE}/channels/${target.channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${target.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { delivered: true };
    const error = `Discord API HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`;
    console.error(`[discord-notifier] workspace ${workspaceId.slice(0, 8)} channel ${target.channelId}: ${error}`);
    return { delivered: false, error };
  } catch (err) {
    const error = `Discord request failed: ${(err as Error).message}`;
    console.error(`[discord-notifier] workspace ${workspaceId.slice(0, 8)}: ${error}`);
    return { delivered: false, error };
  }
}

export async function notifyApprovalCreated(input: {
  workspaceId: string;
  approvalId: string;
  title: string;
  risk: ApprovalRisk;
  what: string;
  why: string;
  prUrl?: string;
  evidenceCount: number;
}): Promise<DiscordDeliveryResult> {
  const dashboardUrl = `${getAppBaseUrl()}/app/approvals?highlight=${encodeURIComponent(input.approvalId)}`;
  return postToDiscordChannel(input.workspaceId, "approvalsChannelId", {
    embeds: [
      {
        title: `[${input.risk.toUpperCase()}] ${input.approvalId} — ${input.title}`,
        description: input.what,
        color: riskColor(input.risk),
        fields: [
          { name: "Summary", value: input.why.slice(0, 900) },
          { name: "Evidence", value: `${input.evidenceCount} verified artifact(s)`, inline: true },
          {
            name: "2FA Gate",
            value: input.risk === "red" ? "Required on Dashboard" : "Direct Discord Approve OK",
            inline: true,
          },
        ],
        footer: { text: "24/7 Autonomous Control Plane" },
        timestamp: new Date().toISOString(),
      },
    ],
    components: [
      {
        type: 1,
        components:
          input.risk === "red"
            ? [
                {
                  type: 2,
                  style: 5,
                  label: "Open Dashboard (2FA Required)",
                  url: dashboardUrl,
                },
                {
                  type: 2,
                  style: 4,
                  label: "Reject",
                  custom_id: `reject:${input.approvalId}`,
                },
              ]
            : [
                {
                  type: 2,
                  style: 3,
                  label: "Approve",
                  custom_id: `approve:${input.approvalId}`,
                },
                {
                  type: 2,
                  style: 4,
                  label: "Reject",
                  custom_id: `reject:${input.approvalId}`,
                },
                {
                  type: 2,
                  style: 5,
                  label: "Inspect",
                  url: input.prUrl || dashboardUrl,
                },
              ],
      },
    ],
  });
}

export async function notifyTaskCompleted(input: {
  workspaceId: string;
  taskId: string;
  title: string;
  branchName: string;
  prNumber: number;
  prUrl: string;
  evidenceCount: number;
}): Promise<DiscordDeliveryResult> {
  return postToDiscordChannel(input.workspaceId, "updatesChannelId", {
    embeds: [
      {
        title: `Sandbox Pipeline Ready: PR #${input.prNumber}`,
        description: `**${input.title}** passed all QA quality gates (lint, typecheck, tests) and Reviewer checks.`,
        color: 0x3b82f6,
        fields: [
          { name: "Branch", value: `\`${input.branchName}\``, inline: true },
          { name: "Evidence IDs", value: String(input.evidenceCount), inline: true },
          { name: "Pull Request", value: input.prUrl },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  });
}

export async function notifyAgentAutoPaused(input: {
  workspaceId: string;
  agentName: string;
  denialsInLastHour: number;
  lastTool: string;
  reasonCode: string;
}): Promise<DiscordDeliveryResult> {
  return postToDiscordChannel(input.workspaceId, "updatesChannelId", {
    embeds: [
      {
        title: `Firewall Auto-Pause: ${input.agentName}`,
        description: `Deterministic Policy Engine halted **${input.agentName}** after **${input.denialsInLastHour}** policy denials within 1 hour.`,
        color: 0xe11d48,
        fields: [
          { name: "Latest Blocked Tool", value: `\`${input.lastTool}\``, inline: true },
          { name: "Reason Code", value: `\`${input.reasonCode}\``, inline: true },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
  });
}

export async function notifyHumanQuestionCreated(input: {
  workspaceId: string;
  questionId: string;
  agentName: string;
  question: string;
  context: string;
}): Promise<DiscordDeliveryResult> {
  const url = `${getAppBaseUrl()}/app/questions`;
  return postToDiscordChannel(input.workspaceId, "updatesChannelId", {
    embeds: [
      {
        title: `Human Input Needed (${input.questionId})`,
        description: `**${input.agentName}** paused and asked:\n> ${input.question}`,
        color: 0xf59e0b,
        fields: [{ name: "Context", value: input.context.slice(0, 900) }],
        timestamp: new Date().toISOString(),
      },
    ],
    components: [
      {
        type: 1,
        components: [{ type: 2, style: 5, label: "Answer in Dashboard", url }],
      },
    ],
  });
}
