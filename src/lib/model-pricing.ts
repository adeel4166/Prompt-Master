/**
 * List-price estimates (USD per 1M tokens) used for FinOps maths: BYOK spend, "API value saved by CLI
 * subscriptions" and prompt-cache savings. Real BYOK spend recorded in usage_logs always wins; these rates are
 * only used where the provider did not bill per token (CLI subscription runs) or for cache-savings estimates.
 */
export interface ModelRate {
  input: number;
  output: number;
  /** Price of a cached input token (cache read). */
  cacheRead: number;
}

export type ModelProviderKey = "claude" | "gemini" | "codex";

export function modelProviderKey(model: string): ModelProviderKey {
  const m = model.toLowerCase();
  if (m.startsWith("gpt-") || /^o\d/.test(m) || m.startsWith("codex") || m.startsWith("chatgpt")) return "codex";
  if (m.startsWith("gemini") || m.startsWith("gemma")) return "gemini";
  return "claude";
}

export function modelRate(model: string): ModelRate {
  const m = model.toLowerCase();
  const p = modelProviderKey(m);
  if (p === "claude") {
    if (m.includes("fable")) return { input: 10, output: 50, cacheRead: 1 };
    if (/^claude-opus-4(-1)?(-\d{8})?$/.test(m)) return { input: 15, output: 75, cacheRead: 1.5 };
    if (m.includes("opus")) return { input: 5, output: 25, cacheRead: 0.5 };
    if (m.includes("haiku-3")) return { input: 0.8, output: 4, cacheRead: 0.08 };
    if (m.includes("haiku")) return { input: 1, output: 5, cacheRead: 0.1 };
    return { input: 3, output: 15, cacheRead: 0.3 };
  }
  if (p === "gemini") {
    if (m.includes("flash-lite") || m.includes("nano")) return { input: 0.1, output: 0.4, cacheRead: 0.025 };
    if (m.includes("flash")) return { input: 0.3, output: 2.5, cacheRead: 0.075 };
    return { input: 1.25, output: 10, cacheRead: 0.31 };
  }
  if (m.includes("nano")) return { input: 0.05, output: 0.4, cacheRead: 0.005 };
  if (m.includes("mini") || m.includes("luna")) return { input: 0.25, output: 2, cacheRead: 0.025 };
  if (m.includes("astra") || m.includes("-pro")) return { input: 5, output: 30, cacheRead: 0.5 };
  if (m === "gpt-4.1") return { input: 2, output: 8, cacheRead: 0.5 };
  return { input: 1.25, output: 10, cacheRead: 0.125 };
}

/** What a run would have cost at API list prices. */
export function listPriceUsd(model: string, inputTokens: number, outputTokens: number, cachedTokens = 0): number {
  const r = modelRate(model);
  return (inputTokens / 1e6) * r.input + (outputTokens / 1e6) * r.output + (cachedTokens / 1e6) * r.cacheRead;
}

/** Money saved because cached tokens were billed at the cache-read rate instead of the full input rate. */
export function cacheSavingsUsd(model: string, cachedTokens: number): number {
  const r = modelRate(model);
  return (cachedTokens / 1e6) * Math.max(0, r.input - r.cacheRead);
}

export const PRICING_NOTE =
  "Estimated at public API list prices. BYOK spend uses the cost recorded for each run; CLI subscription runs are billed by the plan, so their $ value is what the same tokens would cost on the API.";
