"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CalendarClock, Gavel, Loader2, MessagesSquare, Play, Send, Trash2, Users, XCircle } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { formatRelativeTime } from "@/lib/utils";

interface MeetingTurn {
  speakerKind: "jarvis" | "agent";
  speakerId: string | null;
  speakerName: string;
  round: number;
  content: string;
  error?: boolean;
}
interface Meeting {
  id: string;
  title: string;
  agenda: string;
  participantIds: string[];
  status: "scheduled" | "running" | "completed" | "failed" | "cancelled";
  scheduledFor: string | null;
  transcriptJson: MeetingTurn[];
  minutes: string | null;
  actionItemsJson: { title: string; ownerName: string | null; taskId?: string | null }[];
  createdBy: string;
  error: string | null;
  createdAt: string;
}
interface Directive {
  id: string;
  scope: "company" | "department" | "agent";
  targetId: string | null;
  text: string;
  active: boolean;
  createdBy: string;
  createdAt: string;
}
interface AgentMsg {
  id: string;
  threadId: string;
  fromKind: "user" | "jarvis" | "agent";
  fromName: string;
  toName: string | null;
  content: string;
  meetingId: string | null;
  createdAt: string;
}

export type CommandCenterTab = "meetings" | "directives" | "comms";

const field =
  "w-full rounded-lg border border-cyan-500/25 bg-white dark:bg-[#0c162d] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none";
const btn =
  "inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 font-mono text-[11px] font-semibold text-cyan-900 dark:text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50";

const statusColor: Record<Meeting["status"], string> = {
  scheduled: "text-amber-700 dark:text-amber-300 border-amber-400/40 bg-amber-500/10",
  running: "text-cyan-700 dark:text-cyan-300 border-cyan-400/40 bg-cyan-500/10",
  completed: "text-emerald-700 dark:text-emerald-300 border-emerald-400/40 bg-emerald-500/10",
  failed: "text-rose-700 dark:text-rose-300 border-rose-400/40 bg-rose-500/10",
  cancelled: "text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-600 bg-slate-200/40 dark:bg-slate-800/40",
};

export function JarvisCommandCenter({ initialTab = "meetings", refreshKey = 0 }: { initialTab?: CommandCenterTab; refreshKey?: number }) {
  const agents = useWorkspaceStore((s) => s.agents);
  const departments = useWorkspaceStore((s) => s.departments);
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);

  const [tab, setTab] = useState<CommandCenterTab>(initialTab);
  const [data, setData] = useState<{ meetings: Meeting[]; directives: Directive[]; messages: AgentMsg[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openMeeting, setOpenMeeting] = useState<string | null>(null);

  // New meeting form
  const [mTitle, setMTitle] = useState("");
  const [mAgenda, setMAgenda] = useState("");
  const [mAgents, setMAgents] = useState<string[]>([]);
  const [mWhen, setMWhen] = useState("");
  const [mTasks, setMTasks] = useState(true);
  // Directive form
  const [dScope, setDScope] = useState<Directive["scope"]>("company");
  const [dTarget, setDTarget] = useState("");
  const [dText, setDText] = useState("");
  // Direct message form
  const [msgAgent, setMsgAgent] = useState("");
  const [msgText, setMsgText] = useState("");

  useEffect(() => setTab(initialTab), [initialTab]);

  const load = useCallback(async () => {
    const res = await fetch("/api/jarvis/ceo");
    if (res.ok) setData(await res.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Poll while something is running or due soon.
  useEffect(() => {
    if (!data?.meetings.some((m) => m.status === "running" || m.status === "scheduled")) return;
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [data, load]);

  const post = async (key: string, body: Record<string, unknown>, okMsg: string) => {
    setBusy(key);
    try {
      const res = await fetch("/api/jarvis/ceo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
      pushToast({ title: okMsg, variant: "success" });
      await load();
      void refreshWorkspaceLive();
      return json;
    } catch (err) {
      pushToast({ title: "Command Center", description: (err as Error).message, variant: "destructive" });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const targetName = (d: Directive) =>
    d.scope === "company"
      ? "Whole company"
      : d.scope === "department"
      ? departments.find((x) => x.id === d.targetId)?.name ?? d.targetId
      : agentName(d.targetId ?? "");

  const tabs: { id: CommandCenterTab; label: string; icon: typeof Users }[] = [
    { id: "meetings", label: "Meetings", icon: Users },
    { id: "directives", label: "CEO Directives", icon: Gavel },
    { id: "comms", label: "Agent Comms", icon: MessagesSquare },
  ];

  return (
    <div id="jarvis-command-center" className="rounded-2xl border border-cyan-500/25 bg-white/90 dark:bg-[#081022]/90 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-bold tracking-wider text-cyan-900 dark:text-cyan-100">JARVIS COMMAND CENTER</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Jarvis runs your company: meetings between agents, standing orders every agent follows, and agent-to-agent communication. You can also just ask Jarvis in chat.
          </p>
        </div>
        <div className="flex gap-1.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-[11px] ${
                  tab === t.id ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-900 dark:text-cyan-100" : "border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {agents.length === 0 && (
        <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          You have no agents yet. Ask Jarvis: &quot;Set up my company with a Marketing and an Engineering department and hire two agents&quot;, or hire them on the Agents page.
        </p>
      )}

      {!data && (
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}

      {data && tab === "meetings" && (
        <div className="grid gap-4 lg:grid-cols-5">
          <form
            className="lg:col-span-2 space-y-2 rounded-xl border border-cyan-500/15 bg-slate-50 dark:bg-[#0b1428] p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void post(
                "meeting",
                {
                  action: "create_meeting",
                  title: mTitle,
                  agenda: mAgenda || mTitle,
                  agentIds: mAgents,
                  scheduledFor: mWhen ? new Date(mWhen).toISOString() : undefined,
                  createTasks: mTasks,
                },
                mWhen ? "Meeting scheduled" : "Meeting completed"
              ).then((r) => {
                if (r) {
                  setMTitle("");
                  setMAgenda("");
                  setMAgents([]);
                  setMWhen("");
                  if (r.meetingId) setOpenMeeting(r.meetingId);
                }
              });
            }}
          >
            <p className="font-mono text-[11px] font-semibold text-cyan-800 dark:text-cyan-200">Arrange a meeting</p>
            <input className={field} placeholder="Title, e.g. Weekly launch sync" value={mTitle} onChange={(e) => setMTitle(e.target.value)} required minLength={2} />
            <textarea className={`${field} min-h-[64px]`} placeholder="Agenda: what should the agents discuss and decide?" value={mAgenda} onChange={(e) => setMAgenda(e.target.value)} />
            <div className="max-h-32 overflow-y-auto rounded-lg border border-cyan-500/15 p-2 space-y-1">
              {agents.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={mAgents.includes(a.id)}
                    onChange={(e) => setMAgents((prev) => (e.target.checked ? [...prev, a.id].slice(0, 8) : prev.filter((x) => x !== a.id)))}
                  />
                  {a.name} <span className="text-slate-500">· {a.role}</span>
                </label>
              ))}
              {agents.length === 0 && <p className="text-[11px] text-slate-500">No agents.</p>}
            </div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400">
              Time (leave empty to hold it now)
              <input type="datetime-local" className={`${field} mt-1`} value={mWhen} onChange={(e) => setMWhen(e.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={mTasks} onChange={(e) => setMTasks(e.target.checked)} /> Turn action items into tasks
            </label>
            <button type="submit" className={btn} disabled={busy === "meeting" || mAgents.length === 0 || !mTitle.trim()}>
              {busy === "meeting" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : mWhen ? <CalendarClock className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {busy === "meeting" ? "Agents are meeting… (1-3 min)" : mWhen ? "Schedule meeting" : "Hold meeting now"}
            </button>
          </form>

          <div className="lg:col-span-3 space-y-2 max-h-[520px] overflow-y-auto pr-1">
            {data.meetings.length === 0 && <p className="text-xs text-slate-500">No meetings yet.</p>}
            {data.meetings.map((m) => (
              <div key={m.id} className="rounded-xl border border-cyan-500/15 bg-slate-50 dark:bg-[#0b1428] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" className="text-left" onClick={() => setOpenMeeting(openMeeting === m.id ? null : m.id)}>
                    <p className="text-xs font-semibold text-cyan-900 dark:text-cyan-100">{m.title}</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      {m.participantIds.map(agentName).join(", ")} ·{" "}
                      {m.scheduledFor && m.status === "scheduled" ? `at ${new Date(m.scheduledFor).toLocaleString()}` : formatRelativeTime(m.createdAt)}
                    </p>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] ${statusColor[m.status]}`}>{m.status}</span>
                    {m.status === "scheduled" && (
                      <>
                        <button type="button" className={btn} disabled={busy === m.id} onClick={() => void post(m.id, { action: "run_meeting", meetingId: m.id, createTasks: true }, "Meeting completed")}>
                          {busy === m.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} Start now
                        </button>
                        <button type="button" className="rounded p-1 text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-300" title="Cancel meeting" onClick={() => void post(`c-${m.id}`, { action: "cancel_meeting", meetingId: m.id }, "Meeting cancelled")}>
                          <XCircle className="h-4 w-4" />
                        </button>
                      </>
                    )}
                    {m.status === "failed" && (
                      <button type="button" className={btn} disabled={busy === m.id} onClick={() => void post(m.id, { action: "run_meeting", meetingId: m.id, createTasks: true }, "Meeting completed")}>
                        Retry
                      </button>
                    )}
                  </div>
                </div>
                {m.error && <p className="text-[11px] text-rose-700 dark:text-rose-300">{m.error}</p>}
                {openMeeting === m.id && (
                  <div className="space-y-2 border-t border-cyan-500/10 pt-2">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Agenda: {m.agenda}</p>
                    {m.transcriptJson.map((t, i) => (
                      <div key={i} className={`rounded-lg px-2.5 py-1.5 text-[11px] ${t.speakerKind === "jarvis" ? "bg-cyan-500/10 text-cyan-950 dark:text-cyan-50" : "bg-slate-200/50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-200"}`}>
                        <span className={`font-semibold ${t.error ? "text-rose-700 dark:text-rose-300" : "text-cyan-700 dark:text-cyan-300"}`}>{t.speakerName}</span>
                        {t.round > 0 && t.speakerKind === "agent" && <span className="text-slate-500"> · round {t.round}</span>}
                        <p className="whitespace-pre-wrap">{t.content}</p>
                      </div>
                    ))}
                    {m.actionItemsJson.length > 0 && (
                      <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/5 p-2">
                        <p className="font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">ACTION ITEMS</p>
                        {m.actionItemsJson.map((a, i) => (
                          <p key={i} className="text-[11px] text-slate-700 dark:text-slate-200">
                            - {a.title} <span className="text-slate-500 dark:text-slate-400">({a.ownerName ?? "unassigned"}{a.taskId ? ` · task created` : ""})</span>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {data && tab === "directives" && (
        <div className="grid gap-4 lg:grid-cols-5">
          <form
            className="lg:col-span-2 space-y-2 rounded-xl border border-cyan-500/15 bg-slate-50 dark:bg-[#0b1428] p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void post("directive", { action: "issue_directive", scope: dScope, targetId: dScope === "company" ? undefined : dTarget, text: dText }, "Directive issued").then((r) => {
                if (r) setDText("");
              });
            }}
          >
            <p className="font-mono text-[11px] font-semibold text-cyan-800 dark:text-cyan-200">Issue a standing directive</p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">Every targeted agent sees this in its instructions for chats, meetings and coding work.</p>
            <select className={field} value={dScope} onChange={(e) => { setDScope(e.target.value as Directive["scope"]); setDTarget(""); }}>
              <option value="company">Whole company</option>
              <option value="department">One department</option>
              <option value="agent">One agent</option>
            </select>
            {dScope !== "company" && (
              <select className={field} value={dTarget} onChange={(e) => setDTarget(e.target.value)} required>
                <option value="">Select…</option>
                {(dScope === "department" ? departments : agents).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
            <textarea className={`${field} min-h-[72px]`} placeholder="e.g. Always write tests for new code and report deadlines clearly." value={dText} onChange={(e) => setDText(e.target.value)} required minLength={3} maxLength={1000} />
            <button type="submit" className={btn} disabled={busy === "directive" || dText.trim().length < 3 || (dScope !== "company" && !dTarget)}>
              <Gavel className="h-3.5 w-3.5" /> Issue directive
            </button>
          </form>
          <div className="lg:col-span-3 space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {data.directives.length === 0 && <p className="text-xs text-slate-500">No directives yet.</p>}
            {data.directives.map((d) => (
              <div key={d.id} className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${d.active ? "border-cyan-500/20 bg-slate-50 dark:bg-[#0b1428]" : "border-slate-200 dark:border-slate-800 bg-slate-100/30 dark:bg-slate-900/30 opacity-60"}`}>
                <div>
                  <p className="text-[10px] font-mono text-cyan-700 dark:text-cyan-300">
                    {targetName(d)} · {d.active ? "active" : "revoked"} · {formatRelativeTime(d.createdAt)}
                  </p>
                  <p className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap">{d.text}</p>
                  <p className="text-[10px] text-slate-500">by {d.createdBy}</p>
                </div>
                {d.active && (
                  <button type="button" className="rounded p-1 text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-300" title="Revoke directive" onClick={() => void post(`r-${d.id}`, { action: "revoke_directive", directiveId: d.id }, "Directive revoked")}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {data && tab === "comms" && (
        <div className="grid gap-4 lg:grid-cols-5">
          <form
            className="lg:col-span-2 space-y-2 rounded-xl border border-cyan-500/15 bg-slate-50 dark:bg-[#0b1428] p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void post("msg", { action: "message_agent", agentId: msgAgent, message: msgText }, "Agent replied").then((r) => {
                if (r) setMsgText("");
              });
            }}
          >
            <p className="font-mono text-[11px] font-semibold text-cyan-800 dark:text-cyan-200">Message an agent directly</p>
            <select className={field} value={msgAgent} onChange={(e) => setMsgAgent(e.target.value)} required>
              <option value="">Select agent…</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.role}
                </option>
              ))}
            </select>
            <textarea className={`${field} min-h-[72px]`} placeholder="Ask for a status update, give feedback…" value={msgText} onChange={(e) => setMsgText(e.target.value)} required />
            <button type="submit" className={btn} disabled={busy === "msg" || !msgAgent || !msgText.trim()}>
              {busy === "msg" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Send
            </button>
            <p className="text-[10px] text-slate-500">To make agents talk to each other, ask Jarvis, e.g. &quot;Ask Sara to check with Ali when the copy is ready&quot;.</p>
          </form>
          <div className="lg:col-span-3 space-y-2 max-h-[480px] overflow-y-auto pr-1">
            {data.messages.length === 0 && <p className="text-xs text-slate-500">No agent communication yet.</p>}
            {data.messages.map((m) => (
              <div key={m.id} className="rounded-xl border border-cyan-500/15 bg-slate-50 dark:bg-[#0b1428] p-3">
                <p className="text-[10px] font-mono text-cyan-700 dark:text-cyan-300">
                  {m.fromName} → {m.toName ?? "—"} · {formatRelativeTime(m.createdAt)}
                  {m.meetingId ? " · meeting minutes" : ""}
                </p>
                <p className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap">{m.content}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
