"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Bot, FolderKanban, Building2, CheckSquare, FileText, Compass, X } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { StatusDot } from "@/components/ui/status-ui";

const STATIC_PAGES = [
  { label: "Office (Home)", href: "/app/office", group: "Pages" },
  { label: "Departments", href: "/app/departments", group: "Pages" },
  { label: "Agents Directory", href: "/app/agents", group: "Pages" },
  { label: "Hire Agent / Create Wizard", href: "/app/create", group: "Pages" },
  { label: "Projects & Kanban Board", href: "/app/projects", group: "Pages" },
  { label: "Approvals Inbox", href: "/app/approvals", group: "Pages" },
  { label: "Human Questions Inbox", href: "/app/questions", group: "Pages" },
  { label: "Usage & Costs (Claude Usage)", href: "/app/usage", group: "Pages" },
  { label: "Agent Health (HR)", href: "/app/hr", group: "Pages" },
  { label: "Training Queue", href: "/app/training", group: "Pages" },
  { label: "Knowledge Base", href: "/app/knowledge", group: "Pages" },
  { label: "Connectors & Integrations", href: "/app/connectors", group: "Pages" },
  { label: "Alerts & Activity Feed", href: "/app/alerts", group: "Pages" },
  { label: "Discord Control", href: "/app/discord", group: "Pages" },
  { label: "Settings — Profile, Billing, Security, Audit, Reports", href: "/app/settings", group: "Pages" },
  { label: "Public Marketing Landing Page", href: "/", group: "Pages" },
  { label: "Onboarding Wizard", href: "/onboarding", group: "Pages" },
];

export function CommandSearch() {
  const router = useRouter();
  const open = useWorkspaceStore((s) => s.searchOpen);
  const setOpen = useWorkspaceStore((s) => s.setSearchOpen);
  const agents = useWorkspaceStore((s) => s.agents);
  const projects = useWorkspaceStore((s) => s.projects);
  const tasks = useWorkspaceStore((s) => s.kanbanTasks);
  const departments = useWorkspaceStore((s) => s.departments);
  const docs = useWorkspaceStore((s) => s.knowledgeDocs);

  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useWorkspaceStore.getState().searchOpen);
      } else if (e.key === "Escape" && useWorkspaceStore.getState().searchOpen) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (text: string) => !q || text.toLowerCase().includes(q);

    return {
      agents: agents.filter((a) => match(a.name) || match(a.role) || match(a.currentTask)).slice(0, 5),
      departments: departments.filter((d) => match(d.name) || match(d.purpose)).slice(0, 4),
      projects: projects.filter((p) => match(p.name) || match(p.repo)).slice(0, 4),
      tasks: tasks.filter((t) => match(t.title)).slice(0, 4),
      docs: docs.filter((d) => match(d.title)).slice(0, 3),
      pages: STATIC_PAGES.filter((p) => match(p.label)).slice(0, 6),
    };
  }, [query, agents, departments, projects, tasks, docs]);

  if (!open) return null;

  const go = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  const totalCount =
    results.agents.length +
    results.departments.length +
    results.projects.length +
    results.tasks.length +
    results.docs.length +
    results.pages.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[10vh] p-4 backdrop-blur-[2px] animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Global search"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search agents, departments, projects, tasks, docs, or pages..."
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close search"
            className="rounded-md p-1 text-muted-foreground hover:bg-accent"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-3">
          {totalCount === 0 && (
            <p className="py-10 text-center text-xs text-muted-foreground">No matches for &ldquo;{query}&rdquo;.</p>
          )}

          {results.agents.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Agents
              </p>
              {results.agents.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => go(`/app/agents/${a.id}`)}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Bot className="h-4 w-4 text-primary shrink-0" />
                    <div className="truncate">
                      <span className="font-medium">{a.name}</span>
                      <span className="ml-2 text-muted-foreground">{a.role}</span>
                    </div>
                  </div>
                  <StatusDot status={a.status} />
                </button>
              ))}
            </div>
          )}

          {results.departments.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Departments
              </p>
              {results.departments.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => go(`/app/departments/${d.id}`)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent"
                >
                  <Building2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span className="font-medium">{d.name}</span>
                  <span className="truncate text-muted-foreground">{d.purpose}</span>
                </button>
              ))}
            </div>
          )}

          {results.projects.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Projects
              </p>
              {results.projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => go(`/app/projects?project=${p.id}`)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent"
                >
                  <FolderKanban className="h-4 w-4 text-violet-500 shrink-0" />
                  <span className="font-medium">{p.name}</span>
                  <span className="text-muted-foreground">{p.repo}</span>
                </button>
              ))}
            </div>
          )}

          {results.tasks.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Tasks
              </p>
              {results.tasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => go(`/app/projects?project=${t.projectId}`)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent"
                >
                  <CheckSquare className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="truncate font-medium">{t.title}</span>
                </button>
              ))}
            </div>
          )}

          {results.docs.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Knowledge Base
              </p>
              {results.docs.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => go("/app/knowledge")}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent"
                >
                  <FileText className="h-4 w-4 text-sky-500 shrink-0" />
                  <span className="truncate font-medium">{doc.title}</span>
                </button>
              ))}
            </div>
          )}

          {results.pages.length > 0 && (
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Pages
              </p>
              {results.pages.map((p) => (
                <button
                  key={p.href}
                  type="button"
                  onClick={() => go(p.href)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent"
                >
                  <Compass className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="font-medium">{p.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
          <span>Click any item to jump directly</span>
          <span>ESC to close · Ctrl+K to toggle</span>
        </div>
      </div>
    </div>
  );
}
