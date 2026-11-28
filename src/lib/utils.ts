import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Placeholder rendered when a metric has not been reported by the server. */
export const EMPTY_METRIC = "—";

export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return EMPTY_METRIC;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatCurrency(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return EMPTY_METRIC;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Formats a nullable number with a suffix (e.g. "%", "h"), falling back to "—". */
export function formatMetric(n: number | null | undefined, suffix = "", digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return EMPTY_METRIC;
  return `${n.toFixed(digits)}${suffix}`;
}

/** Safe integer percentage — returns 0 when either side is missing, zero or non-finite. */
export function pct(numerator: number | null | undefined, denominator: number | null | undefined): number {
  if (!numerator || !denominator || !Number.isFinite(numerator) || !Number.isFinite(denominator)) return 0;
  return Math.round((numerator / denominator) * 100);
}

export function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return iso || EMPTY_METRIC;
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function formatCountdown(expiresIso: string): string {
  const ts = new Date(expiresIso).getTime();
  if (Number.isNaN(ts)) return EMPTY_METRIC;
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return "Expired";
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  return `${hrs}h ${mins}m left`;
}
