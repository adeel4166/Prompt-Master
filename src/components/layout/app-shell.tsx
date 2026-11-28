"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  Bot,
  FolderKanban,
  ShieldCheck,
  ShieldAlert,
  BarChart3,
  HeartPulse,
  GraduationCap,
  BookOpen,
  Plug,
  Bell,
  Settings,
  Menu,
  X,
  Search,
  Sun,
  Moon,
  OctagonAlert,
  PlayCircle,
  MessageSquareMore,
  HelpCircle,
  ChevronDown,
  ChevronRight,
  Sparkles,
  LogOut,
  ExternalLink,
  Rocket,
  Activity,
  Plus,
  Megaphone,
  Wrench,
} from "lucide-react";
import { JARVIS_SECTIONS } from "@/components/jarvis/jarvis-sections";
import { useWorkspaceStore } from "@/lib/store";
import { PRODUCT_SHORT_NAME } from "@/lib/config";
import { copy } from "@/lib/i18n";
import { cn, formatCurrency, pct } from "@/lib/utils";
import { Button, Badge, Progress } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { CommandSearch } from "./command-search";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const company = useWorkspaceStore((s) => s.company);
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const projects = useWorkspaceStore((s) => s.projects);
  const skills = useWorkspaceStore((s) => s.skills);
  const approvals = useWorkspaceStore((s) => s.approvals);
  const questions = useWorkspaceStore((s) => s.questions);
  const alerts = useWorkspaceStore((s) => s.alerts);
  const currentUser = useWorkspaceStore((s) => s.currentUser);
  const platformAnnouncement = useWorkspaceStore((s) => s.platformAnnouncement);
  const theme = useWorkspaceStore((s) => s.theme);
  const toggleTheme = useWorkspaceStore((s) => s.toggleTheme);
  const setSearchOpen = useWorkspaceStore((s) => s.setSearchOpen);
  const setEmergencyPause = useWorkspaceStore((s) => s.setEmergencyPause);
  const hydrateFromServer = useWorkspaceStore((s) => s.hydrateFromServer);
  const hydratedFromServer = useWorkspaceStore((s) => s.hydratedFromServer);
  const hydrationStatus = useWorkspaceStore((s) => s.hydrationStatus);
  const hydrationError = useWorkspaceStore((s) => s.hydrationError);

  useEffect(() => {
    void hydrateFromServer();
  }, [hydrateFromServer]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [deptsExpanded, setDeptsExpanded] = useState(pathname.startsWith("/app/departments"));
  const [agentsExpanded, setAgentsExpanded] = useState(pathname.startsWith("/app/agents"));
  const [projectsExpanded, setProjectsExpanded] = useState(pathname.startsWith("/app/projects"));
  const [skillsExpanded, setSkillsExpanded] = useState(pathname.startsWith("/app/skills"));
  const [settingsExpanded, setSettingsExpanded] = useState(pathname.startsWith("/app/settings"));
  const [jarvisExpanded, setJarvisExpanded] = useState(pathname.startsWith("/app/jarvis"));
  useEffect(() => {
    if (pathname.startsWith("/app/jarvis")) setJarvisExpanded(true);
  }, [pathname]);
  const [emergencyDialogOpen, setEmergencyDialogOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const handleSignOut = async () => {
    setUserMenuOpen(false);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
  };

  const pendingApprovals = approvals.filter((a) => a.status === "pending").length;
  const openQuestions = questions.filter((q) => q.status === "open").length;
  const openAlerts = alerts.filter((a) => !a.resolved).length;
  const budgetPct = pct(company.monthToDateUsd, company.monthlyBudgetUsd);
  const budgetRemaining = Math.max(0, company.monthlyBudgetUsd - company.monthToDateUsd);

  const navItems = [
    { href: "/app/approvals", label: copy.nav.approvals, icon: ShieldCheck, badge: pendingApprovals, badgeTone: "red" as const },
    { href: "/app/questions", label: copy.nav.questions, icon: HelpCircle, badge: openQuestions, badgeTone: "yellow" as const },
    { href: "/app/usage", label: copy.nav.usage, icon: BarChart3 },
    { href: "/app/hr", label: copy.nav.hr, icon: HeartPulse },
    { href: "/app/training", label: copy.nav.training, icon: GraduationCap },
    { href: "/app/knowledge", label: copy.nav.knowledge, icon: BookOpen },
    { href: "/app/connectors", label: copy.nav.connectors, icon: Plug },
    { href: "/app/alerts", label: copy.nav.alerts, icon: Activity, badge: openAlerts, badgeTone: "default" as const },
    { href: "/app/discord", label: copy.nav.discord, icon: MessageSquareMore },
  ];

  const settingsSubItems = [
    { tab: "profile", label: copy.nav.settingsSub.profile },
    { tab: "billing", label: copy.nav.settingsSub.billing },
    { tab: "security", label: copy.nav.settingsSub.security },
    { tab: "team", label: copy.nav.settingsSub.team },
    { tab: "notifications", label: "Notifications" },
    { tab: "audit", label: copy.nav.settingsSub.audit },
    { tab: "reports", label: copy.nav.settingsSub.reports },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between border-b border-border px-4">
        <Link href="/app/office" className="flex items-center gap-2.5" onClick={() => setMobileNavOpen(false)}>
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-primary-foreground font-bold text-sm shadow-sm">
            {PRODUCT_SHORT_NAME}
          </div>
          <div className="leading-tight">
            <span className="block text-sm font-bold tracking-tight">{copy.brand.name}</span>
            <span className="block text-[10px] text-muted-foreground">Virtual AI Office</span>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close menu"
          className="rounded-lg p-1 text-muted-foreground hover:bg-accent lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Primary sidebar navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {/* Virtual Office Home */}
        <Link
          href="/app/office"
          onClick={() => setMobileNavOpen(false)}
          className={cn(
            "flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors",
            pathname === "/app/office"
              ? "bg-primary/10 text-primary font-semibold"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          )}
        >
          <Building2 className="h-4 w-4 shrink-0" />
          {copy.nav.office}
        </Link>

        {/* Jarvis (AI CEO): chat plus its management pages */}
        <div>
          <div className="flex items-center">
            <Link
              href="/app/jarvis"
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex flex-1 items-center gap-2.5 rounded-l-lg px-3 py-2 text-xs font-medium transition-colors",
                pathname.startsWith("/app/jarvis")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              Jarvis
              <Badge variant="green" className="ml-auto px-1.5 py-0 text-[9px]">CEO</Badge>
            </Link>
            <button
              type="button"
              onClick={() => setJarvisExpanded((v) => !v)}
              aria-label="Toggle Jarvis menu"
              aria-expanded={jarvisExpanded}
              className="rounded-r-lg px-2 py-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {jarvisExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
          {jarvisExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-border pl-3">
              {JARVIS_SECTIONS.map((sec) => {
                const Icon = sec.icon;
                const active = sec.href === "/app/jarvis" ? pathname === "/app/jarvis" : pathname.startsWith(sec.href);
                return (
                  <Link
                    key={sec.href}
                    href={sec.href}
                    onClick={() => setMobileNavOpen(false)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] transition-colors",
                      active ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <Icon className="h-3 w-3 shrink-0" />
                    <span className="truncate">{sec.label}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Dynamic Departments Dropdown */}
        <div>
          <div className="flex items-center">
            <Link
              href="/app/departments"
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex flex-1 items-center gap-2.5 rounded-l-lg px-3 py-2 text-xs font-medium transition-colors",
                pathname.startsWith("/app/departments")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Building2 className="h-4 w-4 shrink-0" />
              {copy.nav.departments}
              <Badge variant="secondary" className="ml-auto px-1.5 py-0 text-[10px]">
                {departments.length}
              </Badge>
            </Link>
            <button
              type="button"
              onClick={() => setDeptsExpanded((v) => !v)}
              aria-label="Toggle departments dropdown"
              className="rounded-r-lg px-2 py-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {deptsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
          {deptsExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-border pl-3">
              {departments.map((d) => {
                const count = agents.filter((a) => a.departmentId === d.id).length;
                return (
                  <Link
                    key={d.id}
                    href={`/app/departments/${d.id}`}
                    onClick={() => setMobileNavOpen(false)}
                    className={cn(
                      "flex items-center justify-between rounded-md px-2 py-1.5 text-[11px] transition-colors",
                      pathname === `/app/departments/${d.id}`
                        ? "bg-primary/10 font-semibold text-primary"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    )}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <span className={cn("h-2 w-2 rounded-full shrink-0", d.paused ? "bg-amber-500" : "bg-emerald-500")} />
                      <span className="truncate">{d.name}</span>
                    </span>
                    <span className="text-[10px] opacity-70">{count}</span>
                  </Link>
                );
              })}
              <Link
                href="/app/create"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium text-primary hover:bg-primary/10"
              >
                <Plus className="h-3 w-3" /> New Department
              </Link>
            </div>
          )}
        </div>

        {/* Dynamic Agents Dropdown */}
        <div>
          <div className="flex items-center">
            <Link
              href="/app/agents"
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex flex-1 items-center gap-2.5 rounded-l-lg px-3 py-2 text-xs font-medium transition-colors",
                pathname.startsWith("/app/agents")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Bot className="h-4 w-4 shrink-0" />
              {copy.nav.agents}
              <Badge variant="secondary" className="ml-auto px-1.5 py-0 text-[10px]">
                {agents.length}
              </Badge>
            </Link>
            <button
              type="button"
              onClick={() => setAgentsExpanded((v) => !v)}
              aria-label="Toggle agents dropdown"
              className="rounded-r-lg px-2 py-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {agentsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
          {agentsExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-border pl-3 max-h-48 overflow-y-auto">
              {agents.map((a) => (
                <Link
                  key={a.id}
                  href={`/app/agents/${a.id}`}
                  onClick={() => setMobileNavOpen(false)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] transition-colors truncate",
                    pathname === `/app/agents/${a.id}`
                      ? "bg-primary/10 font-semibold text-primary"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full shrink-0",
                      a.status === "working"
                        ? "bg-emerald-500"
                        : a.status === "idle"
                        ? "bg-amber-500"
                        : a.status === "stuck"
                        ? "bg-rose-500"
                        : "bg-slate-400"
                    )}
                  />
                  <span className="truncate">{a.name}</span>
                </Link>
              ))}
              <Link
                href="/app/create"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium text-primary hover:bg-primary/10"
              >
                <Plus className="h-3 w-3" /> Hire Agent
              </Link>
            </div>
          )}
        </div>

        {/* Dynamic Projects Dropdown */}
        <div>
          <div className="flex items-center">
            <Link
              href="/app/projects"
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex flex-1 items-center gap-2.5 rounded-l-lg px-3 py-2 text-xs font-medium transition-colors",
                pathname.startsWith("/app/projects")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <FolderKanban className="h-4 w-4 shrink-0" />
              {copy.nav.projects}
              <Badge variant="secondary" className="ml-auto px-1.5 py-0 text-[10px]">
                {projects.length}
              </Badge>
            </Link>
            <button
              type="button"
              onClick={() => setProjectsExpanded((v) => !v)}
              aria-label="Toggle projects dropdown"
              className="rounded-r-lg px-2 py-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {projectsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
          {projectsExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-border pl-3">
              {projects.map((p) => (
                <Link
                  key={p.id}
                  href={`/app/projects?project=${p.id}`}
                  onClick={() => setMobileNavOpen(false)}
                  className="flex items-center justify-between rounded-md px-2 py-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <span className="truncate">{p.name}</span>
                  <span className="text-[10px] opacity-70">{p.status}</span>
                </Link>
              ))}
              <Link
                href="/app/projects"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium text-primary hover:bg-primary/10"
              >
                <Plus className="h-3 w-3" /> New Project
              </Link>
            </div>
          )}
        </div>

        {/* Dynamic Skills Dropdown */}
        <div>
          <div className="flex items-center">
            <Link
              href="/app/skills"
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex flex-1 items-center gap-2.5 rounded-l-lg px-3 py-2 text-xs font-medium transition-colors",
                pathname.startsWith("/app/skills")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Wrench className="h-4 w-4 shrink-0" />
              Skills
              <Badge variant="secondary" className="ml-auto px-1.5 py-0 text-[10px]">
                {skills.length}
              </Badge>
            </Link>
            <button
              type="button"
              onClick={() => setSkillsExpanded((v) => !v)}
              aria-label="Toggle skills dropdown"
              className="rounded-r-lg px-2 py-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {skillsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
          {skillsExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-border pl-3 max-h-44 overflow-y-auto">
              <Link
                href="/app/skills"
                onClick={() => setMobileNavOpen(false)}
                className="block rounded-md px-2 py-1.5 text-[11px] font-medium text-foreground hover:bg-accent"
              >
                Skills Library &amp; Marketplace
              </Link>
              {skills.slice(0, 6).map((sk) => (
                <Link
                  key={sk.id}
                  href="/app/skills"
                  onClick={() => setMobileNavOpen(false)}
                  className="flex items-center justify-between rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <span className="truncate font-mono">{sk.slug}</span>
                </Link>
              ))}
              <Link
                href="/app/skills"
                onClick={() => setMobileNavOpen(false)}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium text-primary hover:bg-primary/10"
              >
                <Plus className="h-3 w-3" /> Import / Create Skill
              </Link>
            </div>
          )}
        </div>

        {navItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href !== "/app/office" && pathname.startsWith(item.href + "/"));
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-colors",
                active
                  ? "bg-primary/10 text-primary font-semibold"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <Badge variant={item.badgeTone} className="px-1.5 py-0 text-[10px]">
                  {item.badge}
                </Badge>
              )}
            </Link>
          );
        })}

        {/* Settings with sub-items */}
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setSettingsExpanded((v) => !v)}
            className={cn(
              "flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-colors",
              pathname.startsWith("/app/settings")
                ? "bg-primary/10 text-primary font-semibold"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4 shrink-0" />
              {copy.nav.settings}
            </span>
            {settingsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
          {settingsExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-border pl-3">
              {settingsSubItems.map((sub) => (
                <Link
                  key={sub.tab}
                  href={`/app/settings?tab=${sub.tab}`}
                  onClick={() => setMobileNavOpen(false)}
                  className="block rounded-md px-2.5 py-1.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {sub.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </nav>

      <div className="border-t border-border p-3 pb-14 space-y-2 shrink-0">
        <Link
          href="/app/create"
          onClick={() => setMobileNavOpen(false)}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors"
        >
          <Bot className="h-3.5 w-3.5" />
          Hire Agent / New Dept
        </Link>
        <div className="rounded-lg bg-muted/60 p-2.5 text-[11px]">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Sandbox Storage</span>
            <span className="font-medium text-foreground">
              {company.storageUsedGb}/{company.storageQuotaGb} GB
            </span>
          </div>
          <Progress value={pct(company.storageUsedGb, company.storageQuotaGb)} className="mt-1.5 h-1.5" />
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-border bg-card z-30">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative flex w-64 max-w-[80vw] flex-col bg-card shadow-2xl">{renderSidebarContent()}</aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex flex-1 flex-col lg:pl-60 min-w-0">
        {/* Platform Broadcast Announcement Banner */}
        {platformAnnouncement && (
          <div className="flex items-center justify-center gap-2 bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white">
            <Megaphone className="h-3.5 w-3.5 shrink-0" />
            <span>{platformAnnouncement}</span>
          </div>
        )}

        {/* Emergency Paused Banner */}
        {company.emergencyPaused && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-rose-600 px-4 py-2 text-xs font-medium text-white">
            <span className="flex items-center gap-2">
              <OctagonAlert className="h-4 w-4" />
              EMERGENCY OFF ACTIVE — All departments and AI agents are halted.
            </span>
            <Button size="sm" variant="secondary" onClick={() => setEmergencyPause(false)} className="h-7 text-xs">
              <PlayCircle className="h-3.5 w-3.5" />
              Resume Company
            </Button>
          </div>
        )}

        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b border-border bg-card/90 px-3 sm:px-4 backdrop-blur-md">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-muted-foreground hover:bg-accent lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="hidden sm:flex items-center gap-2 min-w-0">
              <span className="truncate text-sm font-semibold">{company.name}</span>
              <Badge variant="outline" className="text-[10px]">
                {company.plan}
              </Badge>
            </div>

            {/* Budget pill */}
            <Link
              href="/app/usage"
              title="View Usage & Costs"
              className="hidden xl:flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs hover:bg-accent transition-colors"
            >
              <div>
                <span className="text-muted-foreground">Budget: </span>
                <span className="font-semibold">{formatCurrency(company.monthToDateUsd)}</span>
                <span className="text-muted-foreground"> / {formatCurrency(company.monthlyBudgetUsd)}</span>
                <span className="ml-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                  ({formatCurrency(budgetRemaining)} left)
                </span>
              </div>
              <div className="w-16">
                <Progress value={budgetPct} className="h-1.5" />
              </div>
            </Link>

            {/* Ctrl+K Search trigger */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Open global search"
              className="flex items-center gap-2 rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Search...</span>
              <kbd className="hidden md:inline rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono">Ctrl K</kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Discord Status */}
            <Link
              href="/app/discord"
              className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs hover:bg-accent"
              title="Discord Control Status"
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  company.discordConnected ? "bg-emerald-500" : "bg-slate-400"
                )}
              />
              <span className="text-muted-foreground">Discord</span>
            </Link>

            {/* Pause All / Emergency Off */}
            {company.emergencyPaused ? (
              <Button size="sm" variant="success" onClick={() => setEmergencyPause(false)}>
                <PlayCircle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{copy.actions.resumeAll}</span>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setEmergencyDialogOpen(true)}
                aria-label="Pause All or Emergency Off"
              >
                <OctagonAlert className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Emergency Off</span>
              </Button>
            )}

            {/* Notifications Bell */}
            <Link
              href="/app/approvals"
              aria-label={`Pending approvals: ${pendingApprovals}`}
              className="relative rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Bell className="h-4 w-4" />
              {pendingApprovals > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                  {pendingApprovals}
                </span>
              )}
            </Link>

            {/* Theme toggle */}
            <Button
              size="icon"
              variant="ghost"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              className="h-8 w-8"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </Button>

            {/* User Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-label="Open user menu"
                className="flex items-center gap-2 rounded-full border border-border bg-muted/50 p-1 pr-2.5 text-xs font-medium hover:bg-accent"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
                  {(currentUser?.name || "")
                    .split(" ")
                    .filter(Boolean)
                    .map((p) => p[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase() || "—"}
                </span>
                <span className="hidden sm:inline">{currentUser?.name ? currentUser.name.split(" ")[0] : ""}</span>
              </button>
              {userMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setUserMenuOpen(false)} />
                  <div className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-border bg-card p-1.5 shadow-xl animate-fade-in">
                    <div className="border-b border-border px-3 py-2">
                      <p className="text-xs font-semibold">{currentUser?.name || "—"}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {currentUser ? `${currentUser.email} · ${currentUser.role}` : "Loading account..."}
                      </p>
                    </div>
                    <Link
                      href="/app/settings?tab=profile"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs hover:bg-accent"
                    >
                      <Settings className="h-3.5 w-3.5" /> Profile & 2FA Settings
                    </Link>
                    <Link
                      href="/onboarding"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs hover:bg-accent"
                    >
                      <Rocket className="h-3.5 w-3.5" /> Run Onboarding Wizard
                    </Link>
                    <Link
                      href="/"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs hover:bg-accent"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Public Marketing Site
                    </Link>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-rose-600 hover:bg-rose-500/10"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Log Out
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Page Container */}
        <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-24 max-w-[1600px] w-full mx-auto">
          {hydratedFromServer ? (
            children
          ) : hydrationStatus === "error" ? (
            <div className="mx-auto mt-16 max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/5 p-6 text-center">
              <p className="text-sm font-semibold">Could not load your workspace</p>
              <p className="mt-1 text-xs text-muted-foreground">{hydrationError || "The server did not respond."}</p>
              <Button className="mt-4" size="sm" onClick={() => void hydrateFromServer()}>
                Retry
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 py-24 text-sm text-muted-foreground" role="status" aria-live="polite">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              Loading workspace...
            </div>
          )}
        </main>
      </div>

      {/* Emergency Off Confirmation Dialog */}
      <Dialog
        open={emergencyDialogOpen}
        onClose={() => setEmergencyDialogOpen(false)}
        title="Confirm Emergency Off — Pause All Agents?"
        description="This immediately stops every active agent, halts running sandboxes, and suspends outbound API calls across all departments."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300">
            <p className="font-semibold">What happens when you activate Emergency Off:</p>
            <ul className="mt-1.5 list-disc pl-4 space-y-1">
              <li>
                All {departments.length} department{departments.length === 1 ? "" : "s"} and {agents.length} AI agent
                {agents.length === 1 ? "" : "s"} transition immediately to STOPPED.
              </li>
              <li>Open pull requests remain untouched; no merges or deploys can occur.</li>
              <li>An audit log entry is recorded for this action.</li>
            </ul>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEmergencyDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                void setEmergencyPause(true);
                setEmergencyDialogOpen(false);
              }}
            >
              <OctagonAlert className="h-4 w-4" />
              Yes, Halt Entire Company
            </Button>
          </div>
        </div>
      </Dialog>

      <CommandSearch />
    </div>
  );
}
