"use client";

import React, { useEffect, useState } from "react";
import {
  MessageSquareMore,
  ShieldCheck,
  ExternalLink,
  Eye,
  EyeOff,
  CheckCircle2,
  RefreshCw,
  Send,
  Trash2,
  Info,
  HelpCircle,
  Hash,
  Terminal,
  ChevronDown,
  ChevronUp,
  Lock,
  Sparkles,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";
import { formatRelativeTime } from "@/lib/utils";

interface DiscoveredGuild {
  id: string;
  name: string;
}
interface DiscoveredChannel {
  id: string;
  name: string;
  type: number;
}

export default function DiscordControlCenterPage() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<"connected" | "not_configured" | "invalid">("not_configured");
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [lastHeartbeat, setLastHeartbeat] = useState<string | null>(null);
  const [botUsername, setBotUsername] = useState<string | null>(null);

  // Step 1: Bot Credentials
  const [clientId, setClientId] = useState("");
  const [botToken, setBotToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [discovering, setDiscovering] = useState(false);

  // Step 2: Server & Channel Routing
  const [guilds, setGuilds] = useState<DiscoveredGuild[]>([]);
  const [channels, setChannels] = useState<DiscoveredChannel[]>([]);
  const [manualMode, setManualMode] = useState(false);
  const [guildId, setGuildId] = useState("");
  const [guildName, setGuildName] = useState("");
  const [approvalsChannelId, setApprovalsChannelId] = useState("");
  const [updatesChannelId, setUpdatesChannelId] = useState("");
  const [jarvisChannelId, setJarvisChannelId] = useState("");

  // Actions
  const [saving, setSaving] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [guideOpen, setGuideOpen] = useState(true);

  useEffect(() => {
    void fetch("/api/discord/connection")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const c = data?.connection;
        if (c) {
          setClientId(c.clientId || "");
          setGuildId(c.guildId || "");
          setGuildName(c.guildName || "");
          setApprovalsChannelId(c.approvalsChannelId || "");
          setUpdatesChannelId(c.updatesChannelId || "");
          setJarvisChannelId(c.jarvisChannelId || "");
          setHasSavedToken(Boolean(c.hasBotToken));
          setLastHeartbeat(c.lastHeartbeatAt || null);
          setStatus(c.connected && c.hasBotToken ? "connected" : "not_configured");
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const inviteUrl = clientId.trim()
    ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(
        clientId.trim()
      )}&permissions=274877975552&scope=bot%20applications.commands`
    : "";

  const handleDiscover = async (overrideGuildId?: string) => {
    setDiscovering(true);
    try {
      const res = await fetch("/api/discord/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          botToken: botToken.trim() || undefined,
          guildId: overrideGuildId || guildId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus("invalid");
        throw new Error(data.error || "Could not verify Discord bot token.");
      }

      setBotUsername(data.bot?.username || null);
      if (data.bot?.id && !clientId.trim()) setClientId(data.bot.id);
      const foundGuilds: DiscoveredGuild[] = data.guilds || [];
      const foundChannels: DiscoveredChannel[] = data.channels || [];
      setGuilds(foundGuilds);
      setChannels(foundChannels);

      if (data.selectedGuildId) {
        setGuildId(data.selectedGuildId);
        const match = foundGuilds.find((g) => g.id === data.selectedGuildId);
        if (match) setGuildName(match.name);
      }

      // Smart auto-select matching channel names if empty
      if (foundChannels.length > 0) {
        if (!approvalsChannelId) {
          const ap = foundChannels.find((c) => /approv/i.test(c.name)) || foundChannels[0];
          setApprovalsChannelId(ap.id);
        }
        if (!updatesChannelId) {
          const up = foundChannels.find((c) => /update|ship|eng/i.test(c.name)) || foundChannels[0];
          setUpdatesChannelId(up.id);
        }
        if (!jarvisChannelId) {
          const jv = foundChannels.find((c) => /jarvis|ceo|brief/i.test(c.name)) || foundChannels[0];
          setJarvisChannelId(jv.id);
        }
      }

      setManualMode(foundGuilds.length === 0);
      pushToast({
        title: `Verified Bot: @${data.bot?.username ?? "Bot"}`,
        description: `Found ${foundGuilds.length} server(s) and ${foundChannels.length} text channel(s).`,
        variant: "success",
      });
    } catch (err) {
      pushToast({ title: "Verification Failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setDiscovering(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guildId.trim()) {
      pushToast({ title: "Select a Discord Server", description: "Choose a server or enter a Guild ID.", variant: "warning" });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/discord/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: clientId.trim() || undefined,
          botToken: botToken.trim() || undefined,
          guildId: guildId.trim(),
          guildName: guildName.trim() || "Discord HQ",
          approvalsChannelId: approvalsChannelId.trim() || undefined,
          updatesChannelId: updatesChannelId.trim() || undefined,
          jarvisChannelId: jarvisChannelId.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus("invalid");
        throw new Error(data.error || "Failed to save Discord configuration.");
      }
      setStatus("connected");
      setHasSavedToken(true);
      setBotToken("");
      setLastHeartbeat(new Date().toISOString());
      pushToast({
        title: "Discord Control Plane Saved",
        description: data.commandsRegistered
          ? "Slash commands (/status, /task, /agents, /kill) registered live in Discord."
          : "Configuration encrypted and saved to MySQL.",
        variant: "success",
      });
    } catch (err) {
      pushToast({ title: "Save Failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleTestPing = async () => {
    const targetCh = updatesChannelId || approvalsChannelId || jarvisChannelId;
    if (!targetCh) {
      pushToast({ title: "Select a channel first", description: "Choose at least one channel to receive the test embed.", variant: "warning" });
      return;
    }
    setPinging(true);
    try {
      const res = await fetch("/api/discord/test-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId: targetCh, botToken: botToken.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Test ping failed");
      pushToast({ title: "Test Embed Delivered!", description: "Check your Discord channel for the confirmation card.", variant: "success" });
    } catch (err) {
      pushToast({ title: "Test Ping Failed", description: (err as Error).message, variant: "destructive" });
    } finally {
      setPinging(false);
    }
  };

  const handleDisconnect = async () => {
    const res = await fetch("/api/discord/connection", { method: "DELETE" });
    if (res.ok) {
      setStatus("not_configured");
      setHasSavedToken(false);
      setBotToken("");
      setGuildId("");
      setGuildName("");
      setApprovalsChannelId("");
      setUpdatesChannelId("");
      setJarvisChannelId("");
      pushToast({ title: "Discord Disconnected", description: "Encrypted bot token wiped.", variant: "default" });
    }
  };

  const channelLabel = (id: string, fallback: string) =>
    channels.find((c) => c.id === id)?.name || (id ? `#channel-${id.slice(-4)}` : fallback);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-md">
            <MessageSquareMore className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">Discord Control Center</h1>
              {status === "connected" ? (
                <Badge variant="green">Connected • Listening</Badge>
              ) : status === "invalid" ? (
                <Badge variant="red">Invalid Token</Badge>
              ) : (
                <Badge variant="grey">Not Configured</Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Operate your virtual AI software house directly from your private Discord server — approvals, task dispatch, and Jarvis CEO briefings.
            </p>
          </div>
        </div>

        {lastHeartbeat && status === "connected" && (
          <div className="text-right text-[11px] text-muted-foreground">
            <p className="font-medium text-foreground">{guildName || "Connected Server"}</p>
            <p>Last sync {formatRelativeTime(lastHeartbeat)}</p>
          </div>
        )}
      </div>

      {/* 2-Column Executive Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT / MAIN COLUMN: STEP-BY-STEP BOT CONFIGURATION */}
        <Card className="lg:col-span-7">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">Workspace Discord Bot Configuration</CardTitle>
              <Badge variant="outline" className="gap-1 text-[10px]">
                <Lock className="h-3 w-3 text-emerald-500" /> AES-256-GCM Encrypted
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-5">
            {loading ? (
              <p className="text-xs text-muted-foreground py-8 text-center">Loading workspace Discord settings...</p>
            ) : (
              <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
                {/* STEP 1: BOT CREDENTIALS */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                      1
                    </span>
                    <h2 className="text-sm font-bold">Bot Credentials</h2>
                    {botUsername && <Badge variant="green">@{botUsername}</Badge>}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        Application / Client ID
                        <span
                          title="Found in Discord Developer Portal → General Information → Application ID"
                          className="text-muted-foreground cursor-help"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                        </span>
                      </label>
                      <Input
                        value={clientId}
                        onChange={(e) => setClientId(e.target.value)}
                        placeholder="e.g. 1284901234567890123"
                        className="font-mono text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        Bot Token
                        {hasSavedToken && (
                          <span className="text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                            (Saved in Vault)
                          </span>
                        )}
                      </label>
                      <div className="relative">
                        <Input
                          type={showToken ? "text" : "password"}
                          value={botToken}
                          onChange={(e) => setBotToken(e.target.value)}
                          placeholder={hasSavedToken ? "•••••••••••••••••••• (enter to rotate)" : "Paste Discord Bot Token"}
                          className="pr-9 font-mono text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => setShowToken((v) => !v)}
                          aria-label="Toggle token visibility"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Dynamic 1-Click Invite + Verify Buttons */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    {inviteUrl ? (
                      <a
                        href={inviteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 text-xs font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 transition-colors"
                      >
                        Invite Bot to Discord Server <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        Enter your Client ID above to generate a 1-click Invite link.
                      </span>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={discovering || (!botToken.trim() && !hasSavedToken)}
                      onClick={() => void handleDiscover()}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${discovering ? "animate-spin" : ""}`} />
                      {discovering ? "Fetching..." : "Verify Bot & Fetch Servers/Channels"}
                    </Button>
                  </div>
                </div>

                <hr className="border-border" />

                {/* STEP 2: SERVER & CHANNEL ROUTING */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                        2
                      </span>
                      <h2 className="text-sm font-bold">Server & Channel Routing</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setManualMode((v) => !v)}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      {manualMode ? "Use Smart Dropdowns" : "Enter Channel IDs Manually"}
                    </button>
                  </div>

                  {/* Server (Guild) Selector */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold">Discord Server (Guild)</label>
                    {!manualMode && guilds.length > 0 ? (
                      <Select
                        value={guildId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setGuildId(nextId);
                          const g = guilds.find((x) => x.id === nextId);
                          if (g) setGuildName(g.name);
                          void handleDiscover(nextId);
                        }}
                      >
                        {guilds.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name} ({g.id})
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Input
                          value={guildName}
                          onChange={(e) => setGuildName(e.target.value)}
                          placeholder="Server Name (e.g. NovaCraft HQ)"
                        />
                        <Input
                          value={guildId}
                          onChange={(e) => setGuildId(e.target.value)}
                          placeholder="Discord Guild / Server ID"
                          className="font-mono text-xs"
                          required
                        />
                      </div>
                    )}
                  </div>

                  {/* 3 Dedicated Channel Selectors */}
                  <div className="grid grid-cols-1 gap-4">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-rose-500" /> Approvals Gate Channel
                      </label>
                      {!manualMode && channels.length > 0 ? (
                        <Select value={approvalsChannelId} onChange={(e) => setApprovalsChannelId(e.target.value)}>
                          <option value="">Select channel...</option>
                          {channels.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.name}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          value={approvalsChannelId}
                          onChange={(e) => setApprovalsChannelId(e.target.value)}
                          placeholder="Channel ID for #approvals-gate"
                          className="font-mono text-xs"
                        />
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        Where Green/Yellow/Red approval cards with interactive Approve/Reject buttons are posted.
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        <Hash className="h-3.5 w-3.5 text-blue-500" /> Live Engineering Updates Channel
                      </label>
                      {!manualMode && channels.length > 0 ? (
                        <Select value={updatesChannelId} onChange={(e) => setUpdatesChannelId(e.target.value)}>
                          <option value="">Select channel...</option>
                          {channels.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.name}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          value={updatesChannelId}
                          onChange={(e) => setUpdatesChannelId(e.target.value)}
                          placeholder="Channel ID for #engineering-ship"
                          className="font-mono text-xs"
                        />
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        Where sandbox runs, pull requests, and QA gate results stream in real time.
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-indigo-500" /> Jarvis CEO Command Channel
                      </label>
                      {!manualMode && channels.length > 0 ? (
                        <Select value={jarvisChannelId} onChange={(e) => setJarvisChannelId(e.target.value)}>
                          <option value="">Select channel...</option>
                          {channels.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.name}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          value={jarvisChannelId}
                          onChange={(e) => setJarvisChannelId(e.target.value)}
                          placeholder="Channel ID for #ceo-briefings"
                          className="font-mono text-xs"
                        />
                      )}
                      <p className="text-[11px] text-muted-foreground">
                        Chat directly with Jarvis CEO from Discord to get briefings and dispatch directives.
                      </p>
                    </div>
                  </div>
                </div>

                {/* ACTION BAR */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-border">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="submit" disabled={saving}>
                      <CheckCircle2 className="h-4 w-4" />
                      {saving ? "Saving..." : "Save & Register Slash Commands"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pinging || (!hasSavedToken && !botToken.trim())}
                      onClick={() => void handleTestPing()}
                    >
                      <Send className="h-3.5 w-3.5" />
                      {pinging ? "Sending..." : "Send Test Ping to Discord"}
                    </Button>
                  </div>
                  {status === "connected" && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => void handleDisconnect()}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Disconnect
                    </Button>
                  )}
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        {/* RIGHT COLUMN: 2-MINUTE SETUP GUIDE + SLASH COMMANDS */}
        <div className="lg:col-span-5 space-y-5">
          {/* Interactive 2-Minute Setup Guide Accordion */}
          <Card>
            <CardHeader className="pb-3">
              <button
                type="button"
                onClick={() => setGuideOpen((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <CardTitle className="text-sm flex items-center gap-2">
                  <Info className="h-4 w-4 text-primary" /> 2-Minute Setup Guide
                </CardTitle>
                {guideOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
              </button>
            </CardHeader>
            {guideOpen && (
              <CardContent className="space-y-3 text-xs text-muted-foreground">
                <div className="flex gap-3">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                    1
                  </span>
                  <p>
                    Open the{" "}
                    <a
                      href="https://discord.com/developers/applications"
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-primary hover:underline inline-flex items-center gap-0.5"
                    >
                      Discord Developer Portal <ExternalLink className="h-3 w-3" />
                    </a>{" "}
                    and click <strong>New Application</strong>.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                    2
                  </span>
                  <p>
                    Copy <strong>Application ID</strong> from <em>General Information</em> and paste it into{" "}
                    <strong>Client ID</strong> on the left.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                    3
                  </span>
                  <p>
                    Go to the <strong>Bot</strong> tab → click <strong>Reset Token</strong> → copy into{" "}
                    <strong>Bot Token</strong> → enable <strong>Message Content Intent</strong> under{" "}
                    <em>Privileged Gateway Intents</em> and click Save.
                  </p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                    4
                  </span>
                  <p>
                    Click <strong>Invite Bot to Discord Server</strong>, then click{" "}
                    <strong>Verify Bot & Fetch Servers/Channels</strong> to pick your channels and save.
                  </p>
                </div>
              </CardContent>
            )}
          </Card>

          {/* Live Routing Preview & Slash Command Reference */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <Terminal className="h-4 w-4 text-primary" /> Active Channels & Slash Commands
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="space-y-1.5 rounded-xl bg-muted/40 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Approvals Gate</span>
                  <code className="font-mono font-semibold text-foreground">
                    {channelLabel(approvalsChannelId, "#approvals-gate")}
                  </code>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Engineering Updates</span>
                  <code className="font-mono font-semibold text-foreground">
                    {channelLabel(updatesChannelId, "#engineering-ship")}
                  </code>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Jarvis CEO Channel</span>
                  <code className="font-mono font-semibold text-foreground">
                    {channelLabel(jarvisChannelId, "#ceo-briefings")}
                  </code>
                </div>
              </div>

              <div className="space-y-2">
                {[
                  { cmd: "/status", desc: "Live company overview: active/stuck agents, approvals, and spend." },
                  { cmd: "/task <project> <title>", desc: "Create a Kanban task and dispatch it immediately." },
                  { cmd: "/agents", desc: "List agents with status dots and 1-click Pause/Resume buttons." },
                  { cmd: "/kill", desc: "Emergency Off: immediately pause all agents + write audit log." },
                ].map((item) => (
                  <div key={item.cmd} className="rounded-lg border border-border px-3 py-2">
                    <code className="font-mono text-xs font-bold text-primary">{item.cmd}</code>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{item.desc}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
