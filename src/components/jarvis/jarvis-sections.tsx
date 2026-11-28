"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Gavel, MessageCircle, MessagesSquare, Users, Zap, type LucideIcon } from "lucide-react";

/** The Jarvis area: the chat itself, plus the pages Jarvis uses to run the company. */
export const JARVIS_SECTIONS: { href: string; label: string; short: string; icon: LucideIcon }[] = [
  { href: "/app/jarvis", label: "Chat with Jarvis", short: "Chat", icon: MessageCircle },
  { href: "/app/jarvis/meetings", label: "Meetings", short: "Meetings", icon: Users },
  { href: "/app/jarvis/directives", label: "CEO Directives", short: "Directives", icon: Gavel },
  { href: "/app/jarvis/comms", label: "Agent Comms", short: "Comms", icon: MessagesSquare },
  { href: "/app/jarvis/protocols", label: "Executive Protocols", short: "Protocols", icon: Zap },
];

/** Compact tab bar shown on every Jarvis page (the sidebar dropdown is hidden behind the menu on phones). */
export function JarvisSectionTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Jarvis sections" className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {JARVIS_SECTIONS.map((sec) => {
        const Icon = sec.icon;
        const active = sec.href === "/app/jarvis" ? pathname === "/app/jarvis" : pathname.startsWith(sec.href);
        return (
          <Link
            key={sec.href}
            href={sec.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
              active
                ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200"
                : "border-border bg-card text-muted-foreground hover:border-cyan-500/40 hover:text-foreground"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {sec.short}
          </Link>
        );
      })}
    </nav>
  );
}
