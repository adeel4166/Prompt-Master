/**
 * Executive Protocols: one-click commands a user sends to their Jarvis.
 * Shared by the server (defaults, validation) and the client (icons, editor).
 */

export const PROTOCOL_ICONS = [
  "radio",
  "shield",
  "users",
  "alert",
  "gavel",
  "chart",
  "messages",
  "cpu",
  "zap",
  "target",
  "calendar",
  "rocket",
  "file",
  "brain",
] as const;

export type ProtocolIcon = (typeof PROTOCOL_ICONS)[number];

export interface JarvisProtocol {
  id: string;
  label: string;
  command: string;
  icon: ProtocolIcon;
  pinned: boolean;
  sortOrder: number;
}

export const DEFAULT_PROTOCOLS: Omit<JarvisProtocol, "id" | "sortOrder">[] = [
  { label: "Executive Briefing", command: "Give me a full executive briefing of the company", icon: "radio", pinned: true },
  { label: "Audit All Agents", command: "Audit every agent and tell me who is performing well and who needs attention", icon: "shield", pinned: true },
  { label: "Daily Stand-up Meeting", command: "Hold a stand-up meeting with all agents now about today's priorities and turn the action items into tasks", icon: "users", pinned: true },
  { label: "Diagnose Stuck Agents", command: "Which agents are stuck right now and why? Pause the stuck ones.", icon: "alert", pinned: false },
  { label: "Issue a Directive", command: "Issue a company-wide directive: every agent reports blockers immediately and gives clear deadlines", icon: "gavel", pinned: false },
  { label: "Audit Token Burn", command: "How is our token budget and API spend this month?", icon: "chart", pinned: false },
  { label: "Agents Sync-up", command: "Get the agents to talk to each other and coordinate on their open tasks, then summarize", icon: "messages", pinned: false },
  { label: "Review Approvals", command: "Summarize pending approvals and high-risk items", icon: "cpu", pinned: false },
];

export const MAX_PROTOCOLS = 30;
