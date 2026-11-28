import { INITIAL_AGENTS } from "./agents";
import { INITIAL_COMPANY, INITIAL_DEPARTMENTS } from "./company";
import {
  INITIAL_ACTIVITY,
  INITIAL_AI_CONNECTIONS,
  INITIAL_ALERTS,
  INITIAL_APPROVALS,
  INITIAL_AUDIT_LOG,
  INITIAL_CONNECTORS,
  INITIAL_DISCORD_CHANNELS,
  INITIAL_INVOICES,
  INITIAL_KANBAN_TASKS,
  INITIAL_KNOWLEDGE_DOCS,
  INITIAL_PROJECTS,
  INITIAL_QUESTIONS,
  INITIAL_TEAM,
  INITIAL_TRAINING_REQUESTS,
  INITIAL_USAGE_HISTORY,
} from "./operations";
import type { Agent, Company, Department, JarvisMessage } from "@/lib/types";

// Typed data-access layer: swap these functions with real API / fetch calls when connecting a backend.
export function getInitialMockWorkspace() {
  return {
    company: INITIAL_COMPANY,
    departments: INITIAL_DEPARTMENTS,
    agents: INITIAL_AGENTS,
    projects: INITIAL_PROJECTS,
    kanbanTasks: INITIAL_KANBAN_TASKS,
    approvals: INITIAL_APPROVALS,
    usageHistory: INITIAL_USAGE_HISTORY,
    trainingRequests: INITIAL_TRAINING_REQUESTS,
    knowledgeDocs: INITIAL_KNOWLEDGE_DOCS,
    connectors: INITIAL_CONNECTORS,
    aiConnections: INITIAL_AI_CONNECTIONS,
    alerts: INITIAL_ALERTS,
    activity: INITIAL_ACTIVITY,
    questions: INITIAL_QUESTIONS,
    discordChannels: INITIAL_DISCORD_CHANNELS,
    teamMembers: INITIAL_TEAM,
    auditLog: INITIAL_AUDIT_LOG,
    invoices: INITIAL_INVOICES,
  };
}

export interface JarvisContextSnapshot {
  company: Company;
  departments: Department[];
  agents: Agent[];
  pendingApprovalsCount: number;
  openQuestionsCount: number;
  pendingTrainingCount: number;
}

export function generateJarvisReply(prompt: string, ctx: JarvisContextSnapshot): Omit<JarvisMessage, "id" | "timestamp"> {
  const q = prompt.toLowerCase();
  const working = ctx.agents.filter((a) => a.status === "working").length;
  const stuck = ctx.agents.filter((a) => a.status === "stuck");
  const needsTraining = ctx.agents.filter((a) => a.needsTraining);

  if (q.includes("stuck") || q.includes("behind") || q.includes("qa") || q.includes("problem")) {
    const names = stuck.length ? stuck.map((a) => `${a.name} (${a.role})`).join(" and ") : "no agents right now";
    return {
      sender: "jarvis",
      text: `Currently ${stuck.length} agent(s) are stuck: ${names}. QA is at 84.5% of today's token budget because Tessa hit 4 consecutive timeouts on checkout.spec.ts. I queued Training Request TRN-201 to add a frozen clock fixture and a 2-retry guardrail.`,
      actionLink: { label: "Review Training TRN-201", href: "/app/training" },
    };
  }

  if (q.includes("approval") || q.includes("pending") || q.includes("deploy") || q.includes("red")) {
    return {
      sender: "jarvis",
      text: `You have ${ctx.pendingApprovalsCount} pending approvals in the inbox, including 2 Red (2FA-gated) items from Knox Mercer (Production Canary v2.14.0 and Stripe webhook secret rotation). I recommend bundling the 2 Green items first and resolving Tessa's checkout E2E before approving APR-101.`,
      actionLink: { label: "Open Approvals Inbox", href: "/app/approvals" },
    };
  }

  if (q.includes("cost") || q.includes("budget") || q.includes("token") || q.includes("spend") || q.includes("usage")) {
    const pct = Math.round((ctx.company.monthToDateUsd / ctx.company.monthlyBudgetUsd) * 100);
    return {
      sender: "jarvis",
      text: `We've spent $${ctx.company.monthToDateUsd.toFixed(2)} of our $${ctx.company.monthlyBudgetUsd} monthly budget (${pct}%). Today's usage is ${(ctx.company.todayTokens / 1_000_000).toFixed(2)}M / ${(ctx.company.todayTokenLimit / 1_000_000).toFixed(2)}M tokens. Engineering has a healthy 78% cache hit rate, while QA's retry loop is the top cost anomaly.`,
      actionLink: { label: "Inspect Usage & Costs", href: "/app/usage" },
    };
  }

  if (q.includes("train") || q.includes("hr") || q.includes("score") || q.includes("health")) {
    return {
      sender: "jarvis",
      text: `${needsTraining.length} agents are flagged for training (${needsTraining.map((a) => a.name).join(", ")}). All golden-task simulations show +14 to +23 point score improvements once approved.`,
      actionLink: { label: "Open Agent Health (HR)", href: "/app/hr" },
    };
  }

  if (q.includes("question") || q.includes("inbox") || q.includes("rhea")) {
    return {
      sender: "jarvis",
      text: `There are ${ctx.openQuestionsCount} unanswered questions in your Human Inbox. Answering Rhea's retention question will immediately unblock 11.2 GB of sandbox storage cleanup.`,
      actionLink: { label: "Answer Human Inbox", href: "/app/questions" },
    };
  }

  return {
    sender: "jarvis",
    text: `Executive snapshot for ${ctx.company.name}: ${working} of ${ctx.agents.length} agents are actively working across ${ctx.departments.length} departments. ${stuck.length} stuck, ${ctx.pendingApprovalsCount} pending approvals, and ${ctx.openQuestionsCount} human questions waiting. Ask me about QA blockers, token costs, approvals, or HR training.`,
    actionLink: { label: "View Alerts & Feed", href: "/app/alerts" },
  };
}

export const ONBOARDING_TEMPLATES: Record<
  "Web Agency" | "App Studio" | "Startup",
  {
    tagline: string;
    departments: { name: string; purpose: string }[];
    agentsCount: number;
    highlights: string[];
  }
> = {
  "Web Agency": {
    tagline: "Multi-client landing pages, CMS sites, rapid QA & Figma-to-Next.js sprints.",
    departments: [
      { name: "Frontend Delivery", purpose: "Ship responsive Next.js & Tailwind client sites fast." },
      { name: "Design & Brand", purpose: "Convert Figma kits into reusable components and copy." },
      { name: "QA & SEO", purpose: "Lighthouse, accessibility, visual diffs, and broken-link sweeps." },
    ],
    agentsCount: 9,
    highlights: ["Client-isolated sandboxes", "Visual diff QA pre-configured", "Figma + GitHub PR pipeline"],
  },
  "App Studio": {
    tagline: "Full-stack web + mobile apps with strict API contracts and release engineering.",
    departments: [
      { name: "Mobile & Client", purpose: "Cross-platform UI, offline state, and responsive web views." },
      { name: "Backend & APIs", purpose: "Type-safe APIs, webhooks, auth, and Postgres migrations." },
      { name: "QA Automation", purpose: "Playwright + contract testing on every pull request." },
      { name: "Release & DevOps", purpose: "CI/CD, canary rollouts, and crash telemetry." },
    ],
    agentsCount: 12,
    highlights: ["Red 2FA release gates", "Automated E2E fixtures", "Multi-repo firewall policy"],
  },
  Startup: {
    tagline: "Balanced 4-department virtual software house ready to ship SaaS v1 to scale.",
    departments: [
      { name: "Engineering", purpose: "Full-stack features, APIs, and database migrations." },
      { name: "QA", purpose: "Playwright E2E, security fuzzing, and accessibility checks." },
      { name: "DevOps", purpose: "CI/CD pipelines, sandbox storage, and FinOps monitoring." },
      { name: "Design", purpose: "Design tokens, UX polish, and centralized microcopy." },
    ],
    agentsCount: 14,
    highlights: ["CEO Jarvis + HR Evaluator", "FinOps 80%/100% auto-pause", "Discord + GitHub ready"],
  },
};
