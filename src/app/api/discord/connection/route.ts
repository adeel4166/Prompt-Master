import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { encryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const discordConfigSchema = z.object({
  guildId: z.string().min(4).max(64),
  guildName: z.string().min(1).max(160),
  clientId: z.string().max(64).optional(),
  botToken: z.string().optional(),
  approvalsChannelId: z.string().max(64).optional(),
  updatesChannelId: z.string().max(64).optional(),
  jarvisChannelId: z.string().max(64).optional(),
});

const SLASH_COMMANDS_PAYLOAD = [
  { name: "status", description: "Live workspace overview: agents, approvals, usage, and sandboxes" },
  {
    name: "task",
    description: "Create a Kanban task and dispatch it to the BullMQ sandbox worker",
    options: [
      { name: "project", description: "Project name or ID", type: 3, required: true },
      { name: "title", description: "Task title for the 3-agent pipeline", type: 3, required: true },
    ],
  },
  { name: "agents", description: "List agents with status dots and Pause/Resume controls" },
  { name: "kill", description: "EMERGENCY OFF: immediately pause the entire workspace and all agents" },
];

export async function GET() {
  const session = await requireSession();
  const tenant = withWorkspaceScope(session.workspaceId);
  const conn = await tenant.discordConnections.get();
  return NextResponse.json({
    connection: conn
      ? {
          id: conn.id,
          guildId: conn.guildId,
          guildName: conn.guildName,
          clientId: conn.clientId ?? null,
          approvalsChannelId: conn.approvalsChannelId,
          updatesChannelId: conn.updatesChannelId,
          jarvisChannelId: conn.jarvisChannelId,
          connected: conn.connected,
          hasBotToken: Boolean(conn.encryptedBotToken),
          lastHeartbeatAt: conn.lastHeartbeatAt?.toISOString() ?? null,
        }
      : null,
  });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = discordConfigSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid Discord configuration" }, { status: 400 });
    }

    const rawToken = parsed.data.botToken?.trim();
    let botUsername: string | null = null;
    let commandsRegistered = false;

    // Validate live Discord bot token & auto-register slash commands for this company's bot
    if (rawToken && rawToken.length >= 25 && !rawToken.startsWith("dev_")) {
      const meRes = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bot ${rawToken}` },
      });
      if (!meRes.ok) {
        return NextResponse.json(
          { error: "Discord rejected this bot token (/users/@me failed). Check your Bot Token in Discord Developer Portal." },
          { status: 400 }
        );
      }
      const me = (await meRes.json()) as { id?: string; username?: string };
      botUsername = me.username ?? null;
      const appId = parsed.data.clientId?.trim() || me.id;
      if (appId) {
        const regRes = await fetch(
          `https://discord.com/api/v10/applications/${appId}/guilds/${parsed.data.guildId.trim()}/commands`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bot ${rawToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(SLASH_COMMANDS_PAYLOAD),
          }
        );
        commandsRegistered = regRes.ok;
      }
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.discordConnections.get();
    const encryptedBotToken = rawToken
      ? encryptSecret(rawToken, session.workspaceId)
      : existing?.encryptedBotToken ?? null;

    const saved = await tenant.discordConnections.upsert({
      guildId: parsed.data.guildId.trim(),
      guildName: parsed.data.guildName.trim(),
      clientId: parsed.data.clientId?.trim() || existing?.clientId || null,
      encryptedBotToken,
      approvalsChannelId: parsed.data.approvalsChannelId?.trim() || existing?.approvalsChannelId || null,
      updatesChannelId: parsed.data.updatesChannelId?.trim() || existing?.updatesChannelId || null,
      jarvisChannelId: parsed.data.jarvisChannelId?.trim() || existing?.jarvisChannelId || null,
      connected: true,
      lastHeartbeatAt: new Date(),
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "DISCORD_BOT_CONFIGURED",
      target: `${saved.guildName} (${saved.guildId})`,
      metadata: { botUsername, commandsRegistered, hasToken: Boolean(saved.encryptedBotToken) },
    });

    return NextResponse.json({
      ok: true,
      botUsername,
      commandsRegistered,
      connection: {
        id: saved.id,
        guildId: saved.guildId,
        guildName: saved.guildName,
        clientId: saved.clientId ?? null,
        approvalsChannelId: saved.approvalsChannelId,
        updatesChannelId: saved.updatesChannelId,
        jarvisChannelId: saved.jarvisChannelId,
        connected: saved.connected,
        lastHeartbeatAt: saved.lastHeartbeatAt?.toISOString() ?? null,
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE() {
  const session = await requireSession();
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.discordConnections.disconnect();
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "DISCORD_DISCONNECTED",
    target: "discord_connections",
  });
  return NextResponse.json({ ok: true });
}
