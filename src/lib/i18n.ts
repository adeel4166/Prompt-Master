import { PRODUCT_NAME } from "@/lib/config";

// Centralized UI copy — structured so full i18n/localization can swap dictionaries easily.
export const EN_STRINGS = {
  brand: {
    name: PRODUCT_NAME,
    tagline: "Run your own AI software house",
    subtitle: "Multi-tenant Virtual AI Software House Platform",
  },
  nav: {
    office: "Office",
    departments: "Departments",
    agents: "Agents",
    projects: "Projects",
    approvals: "Approvals",
    questions: "Human Inbox",
    usage: "Usage & Costs",
    hr: "Agent Health (HR)",
    training: "Training",
    knowledge: "Knowledge",
    connectors: "Connectors",
    alerts: "Alerts & Feed",
    discord: "Discord Control",
    settings: "Settings",
    settingsSub: {
      profile: "Profile & 2FA",
      billing: "Billing",
      security: "Security",
      audit: "Audit Log",
      reports: "Reports",
      team: "Team Members",
    },
  },
  status: {
    working: "Working",
    idle: "Idle",
    stuck: "Stuck",
    stopped: "Stopped",
  },
  actions: {
    pauseAll: "Pause All / Emergency Off",
    resumeAll: "Resume Company",
    searchPlaceholder: "Search agents, projects, tasks, pages...",
    askJarvis: "Ask Jarvis (CEO)",
    approve: "Approve",
    reject: "Reject",
    askQuestion: "Ask a question",
    editApprove: "Edit & approve",
    createAgent: "Hire Agent",
    createDepartment: "Create Department",
  },
  office: {
    cardsView: "Cards view",
    floorPlanView: "Floor-plan view",
    jarvisTitle: "CEO Jarvis — Executive Briefing",
  },
  marketing: {
    heroTitle: "Run your own AI software house",
    heroDesc:
      "Hire specialized AI departments, connect your GitHub and API keys, approve risky actions with 2FA, and control your virtual engineering office from one dashboard or Discord.",
    ctaStart: "Launch Your Office",
    ctaSignIn: "Sign In to Workspace",
  },
} as const;

export const copy = EN_STRINGS;
