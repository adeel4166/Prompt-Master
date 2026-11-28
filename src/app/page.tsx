"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Lock,
  KeyRound,
  GitBranch,
  MessageSquareMore,
  ShieldCheck,
  Gauge,
  CheckCircle2,
  ChevronDown,
  Sun,
  Moon,
  Sparkles,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";
import { copy } from "@/lib/i18n";
import { Badge, Button, Card, CardContent } from "@/components/ui/primitives";
import { StatusDot } from "@/components/ui/status-ui";

const FEATURES = [
  {
    icon: Lock,
    title: "Private Isolated Workspaces",
    desc: "Every tenant and department runs inside sandboxed containers with strict network allowlists and PII redaction.",
  },
  {
    icon: KeyRound,
    title: "Bring Your Own AI Keys",
    desc: "Plug in your Claude, OpenAI, and Gemini keys directly. Zero token markup — pay providers at raw API rates.",
  },
  {
    icon: GitBranch,
    title: "Your GitHub, Your Rules",
    desc: "Agents work on feature branches, open clean PRs, and pass automated tests, lint, and security gates before review.",
  },
  {
    icon: MessageSquareMore,
    title: "Discord Control Center",
    desc: "Get morning CEO Jarvis briefings, run /pause-all, or tap Approve buttons straight from your team Discord server.",
  },
  {
    icon: ShieldCheck,
    title: "Approvals & 2FA Safety",
    desc: "Green, Yellow, and Red risk tiers with evidence, cost estimates, 72h expiry timers, and mandatory 2FA on Red deploys.",
  },
  {
    icon: Gauge,
    title: "Hard Token Budgets",
    desc: "Set company, department, and per-agent daily caps with 80% FinOps warnings and instant 100% auto-pause.",
  },
];

const PLANS = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    desc: "Try your first virtual AI squad on a side project.",
    limits: "Up to 5 agents · 5 GB sandbox storage · 2 departments",
    features: [
      "Bring your own Claude / OpenAI / Gemini keys",
      "GitHub PR workflow & quality gates",
      "Green / Yellow / Red approval inbox",
      "CEO Jarvis briefings & floor-plan view",
    ],
    cta: "Start Free",
    highlight: false,
  },
  {
    name: "Pro",
    price: "$99",
    period: "/month",
    desc: "For solo founders & small studios shipping daily.",
    limits: "Up to 20 agents · 50 GB sandbox storage · 10 departments",
    features: [
      "Everything in Free",
      "Built-in Jarvis Neural Voice (50k chars/mo)",
      "Discord Control bot + interactive approvals",
      "HR Evaluator & golden-task agent training",
    ],
    cta: "Start Pro Plan",
    highlight: true,
  },
  {
    name: "Team",
    price: "$249",
    period: "/month",
    desc: "Full multi-department AI software house for growing teams.",
    limits: "Up to 60 agents · 100 GB sandbox storage · 25 departments",
    features: [
      "Everything in Pro",
      "Built-in Jarvis Neural Voice (250k chars/mo)",
      "RBAC roles (Owner / Admin / Approver / Viewer)",
      "Mandatory 2FA on Red actions + immutable Audit Log",
    ],
    cta: "Launch Team Office",
    highlight: false,
  },
];

const FAQS = [
  {
    q: "Do you mark up LLM token pricing?",
    a: `Never. ${PRODUCT_NAME} is 100% Bring Your Own Key (BYOK). You connect your Anthropic, OpenAI, or Google Gemini keys directly and enforce hard 80%/100% budget caps in the dashboard.`,
  },
  {
    q: "Can an AI agent push directly to main or deploy to production?",
    a: "No. By default our sandbox firewall blocks direct pushes to protected branches and gates every production deploy, secret rotation, or destructive migration behind a Red 2FA Approval.",
  },
  {
    q: "What happens if an agent gets stuck in an expensive retry loop?",
    a: `${PRODUCT_NAME} detects consecutive failures, flags the agent STUCK in red on the floor plan, stops token burn at the 100% cap, and lets Jarvis/HR propose a golden-task training patch.`,
  },
  {
    q: "Can I pause the entire company immediately?",
    a: "Yes — the red Emergency Off button sits in the top bar on every page (and /pause-all works in Discord) to halt all departments and sandbox workers immediately.",
  },
];

export default function LandingPage() {
  const theme = useWorkspaceStore((s) => s.theme);
  const toggleTheme = useWorkspaceStore((s) => s.toggleTheme);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-sm">
              {PRODUCT_SHORT_NAME}
            </div>
            <span className="text-sm font-bold tracking-tight">{copy.brand.name}</span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-muted-foreground">
            <a href="#how-it-works" className="hover:text-foreground">How it works</a>
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <a href="#faq" className="hover:text-foreground">FAQ</a>
          </nav>

          <div className="flex items-center gap-2">
            <Button
              size="icon"
              variant="ghost"
              onClick={toggleTheme}
              aria-label="Toggle dark or light theme"
              className="h-8 w-8"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </Button>
            <Link href="/login">
              <Button variant="ghost" size="sm">Log in</Button>
            </Link>
            <Link href="/signup">
              <Button size="sm">Create Workspace</Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:items-center">
          <div className="space-y-6">
            <Badge variant="default" className="px-3 py-1">
              <Sparkles className="h-3.5 w-3.5" /> Multi-Tenant Virtual AI Software House
            </Badge>
            <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl leading-[1.1]">
              {copy.marketing.heroTitle}
            </h1>
            <p className="text-base leading-relaxed text-muted-foreground max-w-xl">
              {copy.marketing.heroDesc}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link href="/signup">
                <Button size="lg">
                  {copy.marketing.ctaStart} <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/login">
                <Button size="lg" variant="outline">
                  Sign In to Workspace
                </Button>
              </Link>
            </div>
            <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-500" /> Bring your own keys</span>
              <span className="flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-500" /> 2FA Red Approvals</span>
              <span className="flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-500" /> 1-Click Emergency Off</span>
            </div>
          </div>

          {/* Live Virtual Office Preview Card */}
          <Card className="overflow-hidden border-primary/25 shadow-xl">
            <div className="flex items-center justify-between border-b border-border bg-muted/50 px-4 py-3 text-xs">
              <span className="font-semibold">NovaCraft AI Studio · Live Floor Plan</span>
              <Badge variant="green">8 Working · 2 Stuck</Badge>
            </div>
            <CardContent className="p-5 space-y-4">
              <div className="rounded-xl border border-primary/25 bg-primary/[0.05] p-3.5 text-xs">
                <p className="font-bold text-primary flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" /> CEO Jarvis Briefing
                </p>
                <p className="mt-1 text-foreground/90">
                  &ldquo;Engineering opened PR #421 cleanly. QA is behind on checkout fixtures — Training TRN-201 is ready (+14 pts). 6 approvals waiting.&rdquo;
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                {[
                  { room: "Engineering", health: "green" as const, agents: [{ n: "Aria", s: "working" as const }, { n: "Devon", s: "working" as const }, { n: "Lin", s: "working" as const }] },
                  { room: "QA", health: "red" as const, agents: [{ n: "Tessa", s: "stuck" as const }, { n: "Noah", s: "working" as const }, { n: "Chloe", s: "stopped" as const }] },
                  { room: "DevOps", health: "yellow" as const, agents: [{ n: "Knox", s: "working" as const }, { n: "Rhea", s: "stuck" as const }, { n: "Omar", s: "idle" as const }] },
                  { room: "Design", health: "green" as const, agents: [{ n: "Mira", s: "working" as const }, { n: "Jules", s: "working" as const }, { n: "Elena", s: "idle" as const }] },
                ].map((r) => (
                  <div key={r.room} className="rounded-xl border border-border bg-card p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{r.room}</span>
                      <Badge variant={r.health} className="px-1.5 py-0 text-[10px]">{r.health}</Badge>
                    </div>
                    <div className="space-y-1">
                      {r.agents.map((a) => (
                        <div key={a.n} className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>{a.n}</span>
                          <StatusDot status={a.s} />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <Link href="/signup" className="block">
                <Button variant="secondary" className="w-full" size="sm">
                  Create Your Private AI Office <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* How It Works in 3 Steps */}
      <section id="how-it-works" className="border-y border-border bg-muted/30 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 space-y-10">
          <div className="text-center max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">How it works in 3 steps</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Go from zero to a supervised multi-department AI software house in under five minutes.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {[
              {
                step: "01",
                title: "Connect GitHub & Your AI Keys",
                desc: "Link your GitHub organization, drop in your Claude, OpenAI, or Gemini keys, and set strict daily token limits.",
              },
              {
                step: "02",
                title: "Pick a Virtual Office Template",
                desc: "Choose Web Agency, App Studio, or Startup to pre-create Engineering, QA, DevOps, and Design rooms with briefs.",
              },
              {
                step: "03",
                title: "Approve, Train & Ship Safely",
                desc: "Agents open PRs and ask questions in Human Inbox. Approve Green/Yellow/Red actions via Dashboard or Discord with 2FA.",
              },
            ].map((item) => (
              <Card key={item.step} className="p-6 space-y-3">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 font-mono text-sm font-bold text-primary">
                  {item.step}
                </span>
                <h3 className="text-base font-bold">{item.title}</h3>
                <p className="text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* 6 Feature Cards */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 space-y-10">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Built like a real engineering organization</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Accountability, guardrails, HR performance reviews, and budget controls baked into every workspace.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <Card key={f.title} className="p-6 space-y-3 hover:border-primary/40 transition-colors">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold">{f.title}</h3>
                <p className="text-xs leading-relaxed text-muted-foreground">{f.desc}</p>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Pricing Plans */}
      <section id="pricing" className="border-y border-border bg-muted/30 py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 space-y-10">
          <div className="text-center max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Simple workspace pricing</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Bring your own AI API keys — pay only for isolated sandboxes, governance, and team seats.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {PLANS.map((plan) => (
              <Card
                key={plan.name}
                className={`flex flex-col justify-between p-6 ${
                  plan.highlight ? "border-2 border-primary shadow-lg" : ""
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold">{plan.name}</h3>
                    {plan.highlight && <Badge variant="default">Most Popular</Badge>}
                  </div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-extrabold">{plan.price}</span>
                    <span className="text-xs text-muted-foreground">{plan.period}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{plan.desc}</p>
                  <div className="rounded-lg bg-muted/60 px-3 py-2 text-[11px] font-semibold">
                    {plan.limits}
                  </div>
                  <ul className="space-y-2 text-xs">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link href="/onboarding" className="mt-6 block">
                  <Button variant={plan.highlight ? "default" : "outline"} className="w-full">
                    {plan.cta}
                  </Button>
                </Link>
              </Card>
            ))}
          </div>

          {/* Plan Limits Comparison Table */}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead className="border-b border-border bg-muted/50 text-[11px] uppercase text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3">Plan Limits & Capabilities</th>
                    <th className="px-5 py-3">Free ($0)</th>
                    <th className="px-5 py-3 text-primary">Pro ($49/mo)</th>
                    <th className="px-5 py-3">Team ($149/mo)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  <tr>
                    <td className="px-5 py-3 font-medium">Active AI Agents</td>
                    <td className="px-5 py-3 text-muted-foreground">Up to 5</td>
                    <td className="px-5 py-3 font-semibold">Up to 12</td>
                    <td className="px-5 py-3 font-semibold">Up to 25</td>
                  </tr>
                  <tr>
                    <td className="px-5 py-3 font-medium">Isolated Sandbox Storage</td>
                    <td className="px-5 py-3 text-muted-foreground">5 GB</td>
                    <td className="px-5 py-3 font-semibold">30 GB</td>
                    <td className="px-5 py-3 font-semibold">100 GB</td>
                  </tr>
                  <tr>
                    <td className="px-5 py-3 font-medium">Departments / Rooms</td>
                    <td className="px-5 py-3 text-muted-foreground">2</td>
                    <td className="px-5 py-3">5</td>
                    <td className="px-5 py-3 font-semibold">Unlimited</td>
                  </tr>
                  <tr>
                    <td className="px-5 py-3 font-medium">Discord Control & Interactive Approvals</td>
                    <td className="px-5 py-3 text-muted-foreground">—</td>
                    <td className="px-5 py-3 text-emerald-600 dark:text-emerald-400 font-semibold">Included</td>
                    <td className="px-5 py-3 text-emerald-600 dark:text-emerald-400 font-semibold">Included</td>
                  </tr>
                  <tr>
                    <td className="px-5 py-3 font-medium">RBAC Roles, Audit Log & Weekly Reports</td>
                    <td className="px-5 py-3 text-muted-foreground">—</td>
                    <td className="px-5 py-3 text-muted-foreground">Basic</td>
                    <td className="px-5 py-3 text-emerald-600 dark:text-emerald-400 font-semibold">Full Enterprise</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-4 py-16 sm:px-6 space-y-6">
        <h2 className="text-center text-2xl font-bold tracking-tight sm:text-3xl">Frequently Asked Questions</h2>
        <div className="space-y-3">
          {FAQS.map((item, idx) => {
            const open = openFaq === idx;
            return (
              <Card key={item.q} className="overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? null : idx)}
                  aria-expanded={open}
                  className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold hover:bg-accent/40"
                >
                  <span>{item.q}</span>
                  <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
                </button>
                {open && (
                  <div className="border-t border-border px-5 py-4 text-xs leading-relaxed text-muted-foreground">
                    {item.a}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border bg-card py-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 text-xs text-muted-foreground">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
              {PRODUCT_SHORT_NAME}
            </div>
            <span className="font-semibold text-foreground">{copy.brand.name}</span>
            <span>· Virtual AI Software House Platform</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/login" className="hover:text-foreground">Log in</Link>
            <Link href="/signup" className="hover:text-foreground">Create Workspace</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
