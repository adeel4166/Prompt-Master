"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Sparkles, Send, X, ArrowRight, Loader2 } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Button, Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

const QUICK_CHIPS = [
  "Which agents are stuck?",
  "Summarize pending approvals",
  "How is our token budget?",
  "Who needs training?",
];

export function JarvisDrawer() {
  const open = useWorkspaceStore((s) => s.jarvisOpen);
  const setOpen = useWorkspaceStore((s) => s.setJarvisOpen);
  const messages = useWorkspaceStore((s) => s.jarvisMessages);
  const send = useWorkspaceStore((s) => s.sendJarvisMessage);
  const pending = useWorkspaceStore((s) => s.jarvisPending);
  const departmentCount = useWorkspaceStore((s) => s.departments.length);
  const hydrated = useWorkspaceStore((s) => s.hydratedFromServer);
  const loadHistory = useWorkspaceStore((s) => s.loadJarvisHistory);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  // Load the saved conversation from the server whenever the drawer opens.
  useEffect(() => {
    if (open) void loadHistory();
  }, [open, loadHistory]);

  // Keep the drawer's own list at the newest message (never scrolls the page).
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, pending, open]);

  const handleSend = (text: string) => {
    if (!text.trim() || pending) return;
    void send(text);
    setDraft("");
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Jarvis CEO assistant"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </span>
          <Sparkles className="h-4 w-4" />
          <span>Jarvis (CEO)</span>
        </button>
      )}

      {open && (
        <aside
          aria-label="Jarvis CEO Chat Panel"
          className="fixed bottom-4 right-4 z-50 flex h-[540px] max-h-[82vh] w-[380px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-fade-in"
        >
          <div className="flex items-center justify-between border-b border-border bg-primary/5 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold leading-tight">Jarvis · CEO Agent</p>
                <p className="text-[11px] text-muted-foreground">
                  {hydrated
                    ? `Watching ${departmentCount} department${departmentCount === 1 ? "" : "s"}`
                    : "Loading workspace..."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Jarvis chat"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4">
            {messages.length === 0 && !pending && (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
                <Sparkles className="h-5 w-5 text-primary/70" />
                <p className="font-medium text-foreground">No messages yet</p>
                <p className="max-w-[260px]">
                  Ask Jarvis about your agents, approvals, budgets or blockers. Answers come from your live workspace.
                </p>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={cn("flex flex-col gap-1", m.sender === "user" ? "items-end" : "items-start")}>
                <div
                  className={cn(
                    "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed",
                    m.sender === "user"
                      ? "bg-primary text-primary-foreground rounded-br-sm"
                      : "bg-muted text-foreground rounded-bl-sm"
                  )}
                >
                  <span className="whitespace-pre-wrap" dir="auto">{m.text}</span>
                  {m.actionLink && (
                    <div className="mt-2">
                      <Link
                        href={m.actionLink.href}
                        onClick={() => setOpen(false)}
                        className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                      >
                        {m.actionLink.label}
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {pending && (
              <div className="flex items-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-muted px-3.5 py-2.5 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Jarvis is thinking...
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-border bg-muted/30 p-3 space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleSend(chip)}
                  className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend(draft);
              }}
              className="flex items-center gap-2"
            >
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask Jarvis for a briefing or action..."
                aria-label="Message Jarvis"
                className="h-9 text-xs"
              />
              <Button type="submit" size="icon" aria-label="Send message to Jarvis">
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </aside>
      )}
    </>
  );
}
