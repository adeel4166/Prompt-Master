/**
 * Workspace blueprints offered during onboarding. These are product definitions
 * (which departments a template provisions), not sample workspace data.
 */
export type BlueprintKey = "Web Agency" | "App Studio" | "Startup";

export interface WorkspaceBlueprint {
  tagline: string;
  departments: { name: string; purpose: string }[];
  /** Agents provisioned by /api/onboarding — one lead agent per department. */
  agentsCount: number;
  highlights: string[];
}

export const ONBOARDING_TEMPLATES: Record<BlueprintKey, WorkspaceBlueprint> = {
  "Web Agency": {
    tagline: "Multi-client landing pages, CMS sites, rapid QA & Figma-to-Next.js sprints.",
    departments: [
      { name: "Frontend Delivery", purpose: "Ship responsive Next.js & Tailwind client sites fast." },
      { name: "Design & Brand", purpose: "Convert Figma kits into reusable components and copy." },
      { name: "QA & SEO", purpose: "Lighthouse, accessibility, visual diffs, and broken-link sweeps." },
    ],
    agentsCount: 3,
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
    agentsCount: 4,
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
    agentsCount: 4,
    highlights: ["CEO Jarvis + HR Evaluator", "FinOps 80%/100% auto-pause", "Discord + GitHub ready"],
  },
};
