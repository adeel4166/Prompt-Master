import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { MOCK_NOW_MS } from "@/lib/config";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatCurrency(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  // Use deterministic MOCK_NOW_MS for mock seed timestamps, and real clock for newly created in-session items
  const refNow = ts > MOCK_NOW_MS ? Date.now() : MOCK_NOW_MS;
  const diffMs = Math.max(0, refNow - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatCountdown(expiresIso: string): string {
  const diffMs = new Date(expiresIso).getTime() - MOCK_NOW_MS;
  if (diffMs <= 0) return "Expired";
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  return `${hrs}h ${mins}m left`;
}
