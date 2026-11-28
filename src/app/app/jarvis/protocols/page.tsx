"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Loader2, Pencil, Pin, PinOff, Play, Plus, RotateCcw, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { useWorkspaceStore } from "@/lib/store";
import { PROTOCOL_ICONS, type JarvisProtocol, type ProtocolIcon } from "@/lib/jarvis-protocols";
import { PROTOCOL_ICON_MAP } from "@/components/jarvis/protocol-icons";

interface Draft {
  id?: string;
  label: string;
  command: string;
  icon: ProtocolIcon;
  pinned: boolean;
}

const EMPTY: Draft = { label: "", command: "", icon: "zap", pinned: false };
const field =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500/40";

export default function JarvisProtocolsPage() {
  const router = useRouter();
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [protocols, setProtocols] = useState<JarvisProtocol[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch("/api/jarvis/protocols")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => setProtocols(d.protocols))
      .catch((e) => {
        setProtocols([]);
        pushToast({ title: "Could not load protocols", description: (e as Error).message, variant: "destructive" });
      });
  }, [pushToast]);

  const call = async (body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/jarvis/protocols", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`);
      setProtocols(d.protocols);
      if (okMsg) pushToast({ title: okMsg, variant: "success" });
      return true;
    } catch (e) {
      pushToast({ title: "Protocols", description: (e as Error).message, variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    const ok = draft.id
      ? await call({ action: "update", id: draft.id, label: draft.label, command: draft.command, icon: draft.icon, pinned: draft.pinned }, "Protocol saved")
      : await call({ action: "create", label: draft.label, command: draft.command, icon: draft.icon, pinned: draft.pinned }, "Protocol added");
    if (ok) setDraft(null);
  };

  const move = (idx: number, dir: -1 | 1) => {
    if (!protocols) return;
    const next = [...protocols];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    setProtocols(next);
    void call({ action: "reorder", ids: next.map((p) => p.id) });
  };

  const run = (p: JarvisProtocol) => router.push(`/app/jarvis?ask=${encodeURIComponent(p.command)}`);

  return (
    <div className="rounded-2xl border border-cyan-500/25 bg-white/90 dark:bg-[#081022]/90 p-4 sm:p-5 space-y-4 text-slate-800 dark:text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-500/10">
            <Zap className="h-5 w-5 text-cyan-700 dark:text-cyan-300" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-cyan-950 dark:text-cyan-50">Executive Protocols</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your one-click commands for Jarvis. Pinned protocols appear as quick buttons above the chat box; all of them are in the ⚡ menu in chat.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Replace your protocols with the default set?")) void call({ action: "reset" }, "Default protocols restored");
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Defaults
          </Button>
          <Button type="button" size="sm" onClick={() => setDraft({ ...EMPTY })}>
            <Plus className="h-3.5 w-3.5" /> New protocol
          </Button>
        </div>
      </div>

      {!protocols && (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}
      {protocols && protocols.length === 0 && (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          No protocols. Add one, e.g. &quot;Weekly sales review&quot;, or restore the defaults.
        </p>
      )}

      <ul className="space-y-2">
        {protocols?.map((p, idx) => {
          const Icon = PROTOCOL_ICON_MAP[p.icon];
          return (
            <li key={p.id} className="flex flex-col gap-2 rounded-xl border border-cyan-500/15 bg-slate-50 dark:bg-[#0b1428] p-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    {p.label}
                    {p.pinned && <Pin className="h-3 w-3 text-cyan-600 dark:text-cyan-400" aria-label="Pinned" />}
                  </p>
                  <p className="line-clamp-2 text-xs text-slate-500 dark:text-slate-400" dir="auto">{p.command}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                <button type="button" onClick={() => run(p)} className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400">
                  <Play className="h-3 w-3" /> Run
                </button>
                <IconBtn title={p.pinned ? "Unpin" : "Pin to chat"} disabled={busy} onClick={() => void call({ action: "update", id: p.id, pinned: !p.pinned })}>
                  {p.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                </IconBtn>
                <IconBtn title="Move up" disabled={busy || idx === 0} onClick={() => move(idx, -1)}>
                  <ArrowUp className="h-3.5 w-3.5" />
                </IconBtn>
                <IconBtn title="Move down" disabled={busy || idx === protocols.length - 1} onClick={() => move(idx, 1)}>
                  <ArrowDown className="h-3.5 w-3.5" />
                </IconBtn>
                <IconBtn title="Edit" disabled={busy} onClick={() => setDraft({ id: p.id, label: p.label, command: p.command, icon: p.icon, pinned: p.pinned })}>
                  <Pencil className="h-3.5 w-3.5" />
                </IconBtn>
                <IconBtn
                  title="Delete"
                  danger
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Delete "${p.label}"?`)) void call({ action: "delete", id: p.id }, "Protocol deleted");
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconBtn>
              </div>
            </li>
          );
        })}
      </ul>

      <Dialog open={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? "Edit protocol" : "New protocol"} description="What Jarvis should do when you run this protocol.">
        {draft && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className="block text-xs font-medium">
              Name
              <input className={`${field} mt-1`} value={draft.label} maxLength={60} required minLength={2} placeholder="Weekly sales review" onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            </label>
            <label className="block text-xs font-medium">
              Command for Jarvis
              <textarea
                className={`${field} mt-1 min-h-[96px]`}
                value={draft.command}
                maxLength={1000}
                required
                minLength={3}
                dir="auto"
                placeholder="Review this week's sales tasks, ask the sales agents for blockers and give me a summary"
                onChange={(e) => setDraft({ ...draft, command: e.target.value })}
              />
            </label>
            <div className="text-xs font-medium">
              Icon
              <div className="mt-1 flex flex-wrap gap-1.5">
                {PROTOCOL_ICONS.map((ic) => {
                  const I = PROTOCOL_ICON_MAP[ic];
                  return (
                    <button
                      key={ic}
                      type="button"
                      onClick={() => setDraft({ ...draft, icon: ic })}
                      aria-label={ic}
                      aria-pressed={draft.icon === ic}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                        draft.icon === ic ? "border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300" : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <I className="h-4 w-4" />
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={draft.pinned} onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })} />
              Pin as a quick button above the chat box
            </label>
            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busy || draft.label.trim().length < 2 || draft.command.trim().length < 3}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

function IconBtn({
  children,
  title,
  onClick,
  disabled,
  danger,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 disabled:opacity-40 ${
        danger ? "hover:bg-rose-500/10 hover:text-rose-600" : "hover:bg-cyan-500/10 hover:text-cyan-700 dark:hover:text-cyan-300"
      }`}
    >
      {children}
    </button>
  );
}
