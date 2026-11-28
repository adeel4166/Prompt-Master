import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/server/auth";
import { getMysqlDb } from "@/lib/server/db";
import { discordConnections, githubInstallations, mcpConnectors, workspaces } from "@/lib/server/schema";
import { logPlatformAudit } from "@/lib/server/super-admin";

const actionSchema = z.object({
  type: z.enum(["disconnect_discord", "disconnect_github"]),
  id: z.string().min(1),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const db = getMysqlDb();
    if (!db) {
      return NextResponse.json({
        githubOauthConfigured: Boolean(process.env.GITHUB_CLIENT_ID),
        githubInstallations: [],
        discordBots: [],
        mcpSummary: [],
      });
    }

    const [wsRows, ghRows, discRows, mcpRows] = await Promise.all([
      db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces),
      db
        .select({
          id: githubInstallations.id,
          workspaceId: githubInstallations.workspaceId,
          org: githubInstallations.org,
          status: githubInstallations.status,
          updatedAt: githubInstallations.updatedAt,
        })
        .from(githubInstallations),
      db
        .select({
          id: discordConnections.id,
          workspaceId: discordConnections.workspaceId,
          guildId: discordConnections.guildId,
          guildName: discordConnections.guildName,
          connected: discordConnections.connected,
          lastHeartbeatAt: discordConnections.lastHeartbeatAt,
        })
        .from(discordConnections),
      db
        .select({
          type: mcpConnectors.slug,
          status: mcpConnectors.status,
        })
        .from(mcpConnectors),
    ]);

    const wsMap = new Map(wsRows.map((w) => [w.id, w.name]));
    const mcpCounts = new Map<string, { connected: number; total: number }>();
    for (const m of mcpRows) {
      const cur = mcpCounts.get(m.type) ?? { connected: 0, total: 0 };
      cur.total += 1;
      if (m.status === "connected") cur.connected += 1;
      mcpCounts.set(m.type, cur);
    }

    return NextResponse.json({
      githubOauthConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
      githubInstallations: ghRows.map((g) => ({
        ...g,
        workspaceName: wsMap.get(g.workspaceId) ?? g.workspaceId,
        updatedAt: g.updatedAt.toISOString(),
      })),
      discordBots: discRows.map((d) => ({
        ...d,
        workspaceName: wsMap.get(d.workspaceId) ?? d.workspaceId,
        lastHeartbeatAt: d.lastHeartbeatAt?.toISOString() ?? null,
      })),
      mcpSummary: Array.from(mcpCounts.entries()).map(([type, stats]) => ({ type, ...stats })),
    });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requireSuperAdmin();
    const body = await request.json();
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid integration action" }, { status: 400 });

    const db = getMysqlDb();
    if (!db) return NextResponse.json({ error: "MySQL required" }, { status: 503 });

    if (parsed.data.type === "disconnect_discord") {
      await db.update(discordConnections).set({ connected: false }).where(eq(discordConnections.id, parsed.data.id));
      await logPlatformAudit(admin, "ADMIN_DISCORD_BOT_DISCONNECTED", "discord_connection", parsed.data.id);
    } else {
      await db.update(githubInstallations).set({ status: "disconnected" }).where(eq(githubInstallations.id, parsed.data.id));
      await logPlatformAudit(admin, "ADMIN_GITHUB_DISCONNECTED", "github_installation", parsed.data.id);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = (err as Error).message;
    return NextResponse.json({ error: msg }, { status: msg === "FORBIDDEN_SUPER_ADMIN" ? 403 : 500 });
  }
}
