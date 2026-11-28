import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";

/**
 * SECURITY: this pool must only ever log in with per-workspace bot tokens decrypted from
 * `discord_connections`. Process-level Discord tokens (e.g. a host/platform bot token inherited from
 * the PM2 environment) are stripped before anything else runs, and never loaded from .env, so
 * discord.js can never pick them up implicitly (it reads process.env.DISCORD_TOKEN by default).
 */
const FORBIDDEN_ENV_TOKENS = ["DISCORD_TOKEN", "DISCORD_BOT_TOKEN", "BOT_TOKEN", "DISCORD_CLIENT_SECRET"];
for (const key of FORBIDDEN_ENV_TOKENS) {
  if (process.env[key]) {
    console.warn(`[pm-bot-pool] Ignoring and removing process-level ${key}; only per-workspace tokens are used.`);
  }
  delete process.env[key];
}

// Auto-load .env when running standalone via `npm run bot:dev`
const envPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !FORBIDDEN_ENV_TOKENS.includes(m[1]) && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

import { decryptSecret } from "../lib/server/crypto";
import { getMysqlDb } from "../lib/server/db";
import { mergeApprovedPullRequest } from "../lib/server/github";
import { askJarvisForWorkspace } from "../lib/server/jarvis";
import { enqueueTaskExecution } from "../lib/server/queue";
import { discordConnections } from "../lib/server/schema";
import { withWorkspaceScope } from "../lib/server/tenant-db";

const APP_BASE_URL = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ?? "";
if (!APP_BASE_URL) {
  console.error("[pm-bot-pool] NEXT_PUBLIC_APP_URL is not configured; dashboard links in Discord would be broken. Exiting.");
  process.exit(1);
}
const POLL_INTERVAL_MS = 15_000;

interface ManagedBotEntry {
  workspaceId: string;
  guildId: string;
  tokenHash: string;
  client: Client;
}

const activeClients = new Map<string, ManagedBotEntry>();
/** Token hashes Discord rejected at login; not retried until the stored token changes (avoids invalid-login bans). */
const rejectedTokenHashes = new Map<string, string>();

function statusDot(status: string): string {
  if (status === "working") return "🟢";
  if (status === "idle") return "🟡";
  if (status === "stuck") return "🔴";
  return "⚫";
}

async function handleSlashCommand(workspaceId: string, interaction: ChatInputCommandInteraction) {
  const tenant = withWorkspaceScope(workspaceId);
  const actor = `Discord:${interaction.user.tag}`;

  if (interaction.commandName === "status") {
    const [ws, ags, apprs, logs, activeSbx] = await Promise.all([
      tenant.workspace.get(),
      tenant.agents.list(),
      tenant.approvals.list(),
      tenant.usageLogs.list(),
      tenant.sandboxRuns.countActive(),
    ]);
    const working = ags.filter((a) => a.status === "working").length;
    const stuck = ags.filter((a) => a.status === "stuck").length;
    const pending = apprs.filter((a) => a.status === "pending");
    const red = pending.filter((a) => a.risk === "red").length;
    const totalTokens = logs.reduce((s, l) => s + l.inputTokens + l.outputTokens, 0);
    const apiSpend = logs.filter((l) => l.authMethod === "api_key").reduce((s, l) => s + l.costUsd, 0);

    const embed = new EmbedBuilder()
      .setTitle(`${ws?.name ?? "Workspace"} — Live Control Plane Status`)
      .setColor(ws?.companyPaused ? 0xe11d48 : 0x10b981)
      .addFields(
        { name: "Emergency Off", value: ws?.companyPaused ? "ACTIVE (Paused)" : "Normal", inline: true },
        { name: "Agents", value: `🟢 ${working} working · 🔴 ${stuck} stuck · ${ags.length} total`, inline: true },
        { name: "Approvals", value: `${pending.length} pending (${red} Red 2FA)`, inline: true },
        { name: "Usage", value: `${totalTokens.toLocaleString()} tok · $${apiSpend.toFixed(2)} API spend`, inline: true },
        {
          name: "Sandboxes",
          value: `${activeSbx} active · ${ws ? `${ws.storageUsedGb}/${ws.storageQuotaGb} GB` : "storage —"}`,
          inline: true,
        }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
    return;
  }

  if (interaction.commandName === "task") {
    const projectQuery = interaction.options.getString("project", true).trim().toLowerCase();
    const title = interaction.options.getString("title", true).trim();
    const projs = await tenant.projects.list();
    const project =
      projs.find((p) => p.id.toLowerCase() === projectQuery) ??
      projs.find((p) => p.name.toLowerCase() === projectQuery) ??
      projs.find((p) => p.name.toLowerCase().includes(projectQuery));

    if (!project) {
      await interaction.reply({
        content: projs.length
          ? `No project matches "${projectQuery}". Available: ${projs.slice(0, 10).map((p) => p.name).join(", ")}`
          : "No projects found in this workspace.",
        ephemeral: true,
      });
      return;
    }

    const ags = await tenant.agents.list();
    const taskId = `task-${crypto.randomBytes(4).toString("hex")}`;
    await tenant.projectTasks.create({
      id: taskId,
      projectId: project.id,
      title,
      description: `Created via Discord /task by ${interaction.user.tag}`,
      kanbanStage: "in_progress",
      priority: "high",
      assignedAgentId: ags[0]?.id ?? null,
      branchName: `agent/${taskId}`,
      prNumber: null,
      prUrl: null,
      qualityGateStatus: null,
      evidenceIds: [],
      reworkCount: 0,
    });

    const queued = await enqueueTaskExecution({
      workspaceId,
      projectId: project.id,
      taskId,
      triggeredBy: actor,
    });

    await interaction.reply({
      content: `Dispatched **${title}** (\`${taskId}\`) in **${project.name}** on branch \`agent/${taskId}\` (Job \`${queued.jobId}\` via ${queued.transport}).`,
    });
    return;
  }

  if (interaction.commandName === "agents") {
    const ags = await tenant.agents.list();
    const lines = ags
      .slice(0, 12)
      .map((a) => `${statusDot(a.status)} **${a.name}** — ${a.role} (\`${a.status}\`, score ${a.score}/100)`);
    const buttons = ags.slice(0, 5).map((a) =>
      new ButtonBuilder()
        .setCustomId(`agent_toggle:${a.id}`)
        .setLabel(`${a.status === "stopped" ? "Resume" : "Pause"} ${a.name.split(" ")[0]}`)
        .setStyle(a.status === "stopped" ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
    await interaction.reply({
      content: lines.join("\n") || "No agents hired yet.",
      components: buttons.length > 0 ? [row] : [],
    });
    return;
  }

  if (interaction.commandName === "kill") {
    await Promise.all([
      tenant.workspace.update({ companyPaused: true }),
      tenant.departments.setAllPaused(true),
      tenant.agents.setAllStatus("stopped"),
      tenant.auditLogs.insert({
        actor,
        action: "EMERGENCY_OFF_ACTIVATED_DISCORD",
        target: `workspace:${workspaceId}`,
      }),
    ]);
    await interaction.reply({
      content: "🛑 **WORKSPACE EMERGENCY OFF ACTIVATED.** All departments and agents have been immediately stopped and logged to `audit_logs`.",
    });
  }
}

async function handleButtonInteraction(workspaceId: string, interaction: ButtonInteraction) {
  const tenant = withWorkspaceScope(workspaceId);
  const actor = `Discord:${interaction.user.tag}`;
  const [action, targetId] = interaction.customId.split(":");

  if (action === "agent_toggle" && targetId) {
    const ag = await tenant.agents.getById(targetId);
    if (!ag) {
      await interaction.reply({ content: "Agent not found.", ephemeral: true });
      return;
    }
    const nextStatus = ag.status === "stopped" ? "working" : "stopped";
    await tenant.agents.update(ag.id, { status: nextStatus });
    await tenant.auditLogs.insert({
      actor,
      action: nextStatus === "stopped" ? "AGENT_PAUSED_DISCORD" : "AGENT_RESUMED_DISCORD",
      target: ag.name,
    });
    await interaction.reply({ content: `${statusDot(nextStatus)} **${ag.name}** is now \`${nextStatus}\`.`, ephemeral: true });
    return;
  }

  if ((action === "approve" || action === "reject") && targetId) {
    const item = await tenant.approvals.getById(targetId);
    if (!item) {
      await interaction.reply({ content: `Approval \`${targetId}\` not found.`, ephemeral: true });
      return;
    }

    if (action === "approve" && item.risk === "red") {
      await interaction.reply({
        content: `🔒 **Red Approval (${item.id}) requires 6-digit TOTP 2FA.**\nVerify & approve here: ${APP_BASE_URL}/app/approvals?highlight=${encodeURIComponent(item.id)}`,
        ephemeral: true,
      });
      return;
    }

    if (action === "approve") {
      let mergeNote = "";
      if (item.source.repoFullName && item.source.prNumber) {
        // Merge first; only record the approval once GitHub confirms the merge.
        try {
          await mergeApprovedPullRequest({
            workspaceId,
            repoFullName: item.source.repoFullName,
            prNumber: item.source.prNumber,
            commitTitle: `${item.title} (Approved in Discord by ${interaction.user.tag})`,
            actor,
          });
        } catch (err) {
          await interaction.reply({
            content: `⚠️ PR #${item.source.prNumber} could not be merged: ${(err as Error).message.slice(0, 300)}. Approval left pending.`,
            ephemeral: true,
          });
          return;
        }
        mergeNote = ` & merged PR #${item.source.prNumber}`;
      }
      await tenant.approvals.updateStatus(item.id, "approved", { twoFactorVerified: false });
      if (mergeNote && item.source.taskId) {
        await tenant.projectTasks.update(item.source.taskId, { kanbanStage: "done" });
      }
      await tenant.auditLogs.insert({ actor, action: "APPROVAL_APPROVED_DISCORD", target: `${item.id} — ${item.title}` });
      await interaction.update({ content: `✅ **APPROVED** by ${interaction.user.tag}${mergeNote}.`, components: [] });
      return;
    }

    await tenant.approvals.updateStatus(item.id, "rejected", {
      payloadPatch: { rejectionReason: `Rejected via Discord by ${interaction.user.tag}` },
    });
    await tenant.auditLogs.insert({ actor, action: "APPROVAL_REJECTED_DISCORD", target: `${item.id} — ${item.title}` });
    await interaction.update({ content: `❌ **REJECTED** by ${interaction.user.tag}.`, components: [] });
  }
}

async function spawnWorkspaceBot(workspaceId: string, guildId: string, token: string, tokenHash: string) {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  });

  client.once(Events.ClientReady, async (readyClient) => {
    console.log(`[pm-bot-pool] Workspace ${workspaceId.slice(0, 8)} bot online as ${readyClient.user.tag} (guild ${guildId})`);
    await withWorkspaceScope(workspaceId).discordConnections.updateHeartbeat().catch(() => {});
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.guildId !== guildId) return;
    try {
      // Control actions (approve/reject, /task, /kill, agent toggles) are restricted to server managers.
      const privileged =
        interaction.isButton() ||
        (interaction.isChatInputCommand() && ["task", "kill"].includes(interaction.commandName));
      if (privileged && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        if (interaction.isRepliable()) {
          await interaction.reply({ content: "⛔ You need the **Manage Server** permission to control this workspace.", ephemeral: true });
        }
        return;
      }
      if (interaction.isChatInputCommand()) {
        await handleSlashCommand(workspaceId, interaction);
      } else if (interaction.isButton()) {
        await handleButtonInteraction(workspaceId, interaction);
      }
    } catch (err) {
      console.error(`[pm-bot-pool] Interaction error (${workspaceId.slice(0, 8)}):`, (err as Error).message);
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot || message.guildId !== guildId) return;
    try {
      const conn = await withWorkspaceScope(workspaceId).discordConnections.get();
      if (!conn || conn.jarvisChannelId !== message.channelId) return;
      // Jarvis can run control tools (pause agents, emergency off), so only server managers may use it.
      if (!message.member?.permissions.has(PermissionFlagsBits.ManageGuild)) return;
      const reply = await askJarvisForWorkspace(workspaceId, `Discord:${message.author.tag}`, message.content);
      if ("startThread" in message && !message.hasThread) {
        const thread = await message.startThread({ name: `Jarvis: ${message.content.slice(0, 60) || "Briefing"}`, autoArchiveDuration: 60 });
        await thread.send(reply.reply.slice(0, 1900));
      } else {
        await message.reply(reply.reply.slice(0, 1900));
      }
    } catch (err) {
      console.error(`[pm-bot-pool] Jarvis thread error (${workspaceId.slice(0, 8)}):`, (err as Error).message);
    }
  });

  activeClients.set(workspaceId, { workspaceId, guildId, tokenHash, client });
  await client.login(token).catch((err) => {
    console.error(`[pm-bot-pool] Login failed for workspace ${workspaceId.slice(0, 8)}:`, (err as Error).message);
    rejectedTokenHashes.set(workspaceId, tokenHash);
    activeClients.delete(workspaceId);
    client.destroy();
  });
}

async function syncBotPool() {
  const db = getMysqlDb();
  if (!db) {
    console.log("[pm-bot-pool] MySQL not configured — waiting in standby.");
    return;
  }

  const rows = await db
    .select()
    .from(discordConnections)
    .where(eq(discordConnections.connected, true));

  const desiredWorkspaceIds = new Set<string>();

  for (const row of rows) {
    if (!row.encryptedBotToken) continue;
    let token: string;
    try {
      token = decryptSecret(row.encryptedBotToken, row.workspaceId).trim();
    } catch (err) {
      console.error(`[pm-bot-pool] Cannot decrypt bot token for workspace ${row.workspaceId.slice(0, 8)}:`, (err as Error).message);
      continue;
    }
    if (!token) continue;

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    if (rejectedTokenHashes.get(row.workspaceId) === tokenHash) continue;
    rejectedTokenHashes.delete(row.workspaceId);
    desiredWorkspaceIds.add(row.workspaceId);
    const existing = activeClients.get(row.workspaceId);

    if (existing && existing.tokenHash === tokenHash && existing.guildId === row.guildId) {
      await withWorkspaceScope(row.workspaceId).discordConnections.updateHeartbeat().catch(() => {});
      continue;
    }

    if (existing) {
      existing.client.destroy();
      activeClients.delete(row.workspaceId);
    }

    await spawnWorkspaceBot(row.workspaceId, row.guildId, token, tokenHash);
  }

  // Tear down bots for disconnected or deleted workspaces
  for (const [wsId, entry] of activeClients.entries()) {
    if (!desiredWorkspaceIds.has(wsId)) {
      console.log(`[pm-bot-pool] Stopping bot for disconnected workspace ${wsId.slice(0, 8)}`);
      entry.client.destroy();
      activeClients.delete(wsId);
    }
  }
}

async function startBotPool() {
  console.log("[pm-bot-pool] Starting Multi-Tenant Per-Company Discord Bot Pool Manager (polling every 15s)...");
  await syncBotPool();
  if (process.env.BOT_POOL_ONCE === "true") {
    console.log(`[pm-bot-pool] One-shot sync complete (${activeClients.size} active bots).`);
    process.exit(0);
  }
  setInterval(() => void syncBotPool(), POLL_INTERVAL_MS);
}

startBotPool().catch((err) => {
  console.error("[pm-bot-pool] Fatal error:", (err as Error).message);
  process.exit(1);
});
