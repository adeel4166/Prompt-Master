import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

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
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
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

    const rawToken = parsed.data.botToken?.trim().replace(/^Bot\s+/i, "") || "";
    const tenant = withWorkspaceScope(session.workspaceId);
    const existing = await tenant.discordConnections.get();

    // Always verify the token that will be used (new one, or the stored one) against Discord.
    let tokenToVerify = rawToken;
    if (!tokenToVerify && existing?.encryptedBotToken) {
      try {
        tokenToVerify = decryptSecret(existing.encryptedBotToken, session.workspaceId);
      } catch {
        return NextResponse.json({ error: "Stored Discord bot token could not be decrypted. Paste the token again." }, { status: 400 });
      }
    }
    if (!tokenToVerify) {
      return NextResponse.json({ error: "A Discord Bot Token is required." }, { status: 400 });
    }

    const authHeaders = { Authorization: `Bot ${tokenToVerify}` };
    const meRes = await fetch("https://discord.com/api/v10/users/@me", {
      headers: authHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (!meRes.ok) {
      return NextResponse.json(
        { error: `Discord rejected this bot token (/users/@me HTTP ${meRes.status}). Check the Bot Token in the Discord Developer Portal.` },
        { status: 400 }
      );
    }
    const me = (await meRes.json()) as { id?: string; username?: string };
    const botUsername: string | null = me.username ?? null;

    // The bot must actually be a member of the configured guild.
    const guildId = parsed.data.guildId.trim();
    const guildRes = await fetch(`https://discord.com/api/v10/guilds/${guildId}`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (!guildRes.ok) {
      return NextResponse.json(
        { error: `The bot cannot access guild ${guildId} (HTTP ${guildRes.status}). Invite the bot to that server first.` },
        { status: 400 }
      );
    }

    let commandsRegistered = false;
    let commandsError: string | null = null;
    const appId = parsed.data.clientId?.trim() || me.id;
    if (appId) {
      const regRes = await fetch(`https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`, {
        method: "PUT",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify(SLASH_COMMANDS_PAYLOAD),
        signal: AbortSignal.timeout(10_000),
      });
      commandsRegistered = regRes.ok;
      if (!regRes.ok) {
        commandsError = `Slash command registration failed (HTTP ${regRes.status}): ${(await regRes.text().catch(() => "")).slice(0, 160)}`;
      }
    } else {
      commandsError = "Could not determine the Discord application ID to register slash commands.";
    }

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
      // Heartbeat is written by the bot pool once the gateway session is actually online.
      lastHeartbeatAt: existing?.lastHeartbeatAt ?? null,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "DISCORD_BOT_CONFIGURED",
      target: `${saved.guildName} (${saved.guildId})`,
      metadata: { botUsername, commandsRegistered, commandsError, hasToken: Boolean(saved.encryptedBotToken) },
    });

    return NextResponse.json({
      ok: true,
      botUsername,
      commandsRegistered,
      commandsError,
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
    return errorResponse(err);
  }
}

export async function DELETE() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  await tenant.discordConnections.disconnect();
  await tenant.auditLogs.insert({
    actor: session.name,
    action: "DISCORD_DISCONNECTED",
    target: "discord_connections",
  });
  return NextResponse.json({ ok: true });
}
