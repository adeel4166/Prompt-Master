import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { decryptSecret } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { PRODUCT_NAME } from "@/lib/config";
import { errorResponse } from "@/lib/server/http-errors";

const pingSchema = z.object({
  channelId: z.string().min(5),
  botToken: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = pingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Select a valid Discord channel first." }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const [ws, existing] = await Promise.all([tenant.workspace.get(), tenant.discordConnections.get()]);

    let token = parsed.data.botToken?.trim().replace(/^Bot\s+/i, "") || "";
    if (!token && existing?.encryptedBotToken) {
      try {
        token = decryptSecret(existing.encryptedBotToken, session.workspaceId);
      } catch {
        return NextResponse.json({ error: "Stored Discord bot token could not be decrypted." }, { status: 400 });
      }
    }
    if (!token) {
      return NextResponse.json({ error: "No Discord Bot Token saved or provided." }, { status: 400 });
    }

    const res = await fetch(`https://discord.com/api/v10/channels/${parsed.data.channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${token}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        embeds: [
          {
            title: `✅ ${PRODUCT_NAME} — Discord Control Plane Connected`,
            description: `Workspace **${ws?.name ?? "Studio"}** is live and linked to this channel. Slash commands (\`/status\`, \`/task\`, \`/agents\`, \`/kill\`) and real-time approval cards are active.`,
            color: 0x10b981,
            footer: { text: `Triggered by ${session.name}` },
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return NextResponse.json(
        { error: `Discord API rejected message (${res.status}). Check bot permissions in that channel. ${errText.slice(0, 120)}` },
        { status: 400 }
      );
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "DISCORD_TEST_PING_SENT",
      target: parsed.data.channelId,
    });

    return NextResponse.json({ ok: true, message: "Test embed delivered to Discord." });
  } catch (err) {
    return errorResponse(err);
  }
}
