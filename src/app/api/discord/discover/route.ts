import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const discoverSchema = z.object({
  botToken: z.string().optional(),
  guildId: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = discoverSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
    }

    let token = parsed.data.botToken?.trim() || "";
    if (!token) {
      const existing = await withWorkspaceScope(session.workspaceId).discordConnections.get();
      if (existing?.encryptedBotToken) {
        token = decryptSecret(existing.encryptedBotToken, session.workspaceId);
      }
    }

    if (!token) {
      return NextResponse.json({ error: "Enter your Discord Bot Token first." }, { status: 400 });
    }

    const headers = { Authorization: `Bot ${token.replace(/^Bot\s+/i, "")}` };

    // 1. Verify Bot Token via GET /users/@me
    const meRes = await fetch("https://discord.com/api/v10/users/@me", { headers, signal: AbortSignal.timeout(10_000) });
    if (!meRes.ok) {
      return NextResponse.json(
        { error: `Invalid Discord Bot Token (HTTP ${meRes.status}). Check that you copied the Bot Token (not Client Secret).` },
        { status: 400 }
      );
    }
    const botUser = (await meRes.json()) as { id: string; username: string; discriminator?: string };

    // 2. Fetch Guilds via GET /users/@me/guilds
    const guildsRes = await fetch("https://discord.com/api/v10/users/@me/guilds", { headers, signal: AbortSignal.timeout(10_000) });
    if (!guildsRes.ok) {
      return NextResponse.json(
        { error: `Discord refused to list the bot's servers (HTTP ${guildsRes.status}).` },
        { status: 502 }
      );
    }
    const guildsData = (await guildsRes.json()) as { id: string; name: string; icon?: string | null }[];

    const selectedGuildId = parsed.data.guildId || guildsData[0]?.id || "";
    let channels: { id: string; name: string; type: number }[] = [];
    let channelsError: string | null = null;

    // 3. Fetch Text Channels for selected Guild
    if (selectedGuildId) {
      const chRes = await fetch(`https://discord.com/api/v10/guilds/${selectedGuildId}/channels`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!chRes.ok) {
        channelsError = `Could not list channels for guild ${selectedGuildId} (HTTP ${chRes.status}).`;
      } else {
        const rawChannels = (await chRes.json()) as { id: string; name: string; type: number }[];
        // type 0 = GUILD_TEXT, type 5 = GUILD_ANNOUNCEMENT
        channels = rawChannels
          .filter((c) => c.type === 0 || c.type === 5)
          .map((c) => ({ id: c.id, name: `#${c.name}`, type: c.type }));
      }
    }

    return NextResponse.json({
      ok: true,
      bot: { id: botUser.id, username: botUser.username },
      guilds: guildsData.map((g) => ({ id: g.id, name: g.name })),
      selectedGuildId,
      channels,
      channelsError,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
