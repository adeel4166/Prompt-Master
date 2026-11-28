import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import type { AIAuthMethod, AIProviderId, ModelId } from "@/lib/types";
import { decryptCliSessionMetadata, decryptSecret } from "./crypto";
import { CLI_DISCONTINUED, runWorkspaceCli } from "./cli-sessions";
import { redactSecrets } from "./policy-engine";
import { getAgentProgressiveSkillIndex } from "./skills";
import { withWorkspaceScope } from "./tenant-db";

export interface ModelCallInput {
  workspaceId: string;
  agentId: string;
  departmentId: string;
  actor: string;
  model: ModelId | string;
  systemPrompt: string;
  userMessage: string;
  /** Earlier turns of the conversation (oldest first), sent as real multi-turn context. */
  history?: { role: "user" | "assistant"; content: string }[];
  preferredAuth?: "auto" | "api_key" | "cli_session";
  /** Max output tokens for API-key calls (default 1024). */
  maxTokens?: number;
  /** Timeout for CLI-session calls in ms (default 120s). */
  cliTimeoutMs?: number;
  /** Skip appending the agent's progressive skill index to the system prompt. */
  skipSkillIndex?: boolean;
  /** Images attached to the new user message (screenshots, photos). Sent as real vision input. */
  images?: ModelImageInput[];
}

export interface ModelImageInput {
  /** image/png, image/jpeg, image/webp or image/gif */
  mediaType: string;
  base64: string;
}

export interface ModelCallResult {
  text: string;
  provider: AIProviderId;
  model: string;
  authMethod: AIAuthMethod;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  runtimeMs: number;
  budgetWarning80Pct: boolean;
  /** Always true: the gateway never returns synthetic text. Kept for API compatibility. */
  liveSdkUsed: boolean;
  /** True when token counts are estimated from characters (CLI sessions do not report usage). */
  tokensEstimated: boolean;
}

export type AIGatewayErrorCode =
  | "NO_PROVIDER_CONNECTED"
  | "PROVIDER_AUTH_MISMATCH"
  | "PROVIDER_KEY_INVALID"
  | "CLI_SESSION_EXPIRED"
  | "PROVIDER_CALL_FAILED"
  | "EMPTY_RESPONSE";

/**
 * Typed error thrown whenever a model call cannot produce a real model response.
 * Callers must surface `message` to the user / task status — there is no canned fallback text.
 */
export class AIGatewayError extends Error {
  readonly code: AIGatewayErrorCode;
  readonly provider: AIProviderId;
  constructor(code: AIGatewayErrorCode, provider: AIProviderId, message: string) {
    super(message);
    this.name = "AIGatewayError";
    this.code = code;
    this.provider = provider;
  }
}

export function isAIGatewayError(err: unknown): err is AIGatewayError {
  return err instanceof AIGatewayError;
}

export function resolveProvider(model: string): AIProviderId {
  if (model.startsWith("gpt-") || /^o\d/.test(model)) return "openai";
  if (model.startsWith("gemini-")) return "google";
  return "anthropic";
}

/** Maps the app's model aliases onto concrete provider API model IDs. Unknown IDs pass through unchanged. */
/** Keeps alternating, non-empty turns that start with the user (required by the provider APIs). */
function normalizeHistory(history: ModelCallInput["history"]): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const t of (history ?? []).slice(-20)) {
    const content = (t?.content ?? "").trim();
    if (!content || (t.role !== "user" && t.role !== "assistant")) continue;
    if (out.length === 0 && t.role !== "user") continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += `\n\n${content}`;
    else out.push({ role: t.role, content });
  }
  // The new message is a user turn, so history must end on an assistant turn.
  while (out.length && out[out.length - 1].role === "user") out.pop();
  return out;
}

function resolveApiModelId(model: string): string {
  switch (model) {
    case "claude-sonnet-4":
      return "claude-sonnet-4-20250514";
    case "claude-opus-4":
      return "claude-opus-4-20250514";
    case "claude-haiku-3.5":
      return "claude-3-5-haiku-latest";
    case "gpt-5-codex":
      // gpt-5-codex is Responses-API only; chat completions uses gpt-5.
      return "gpt-5";
    default:
      return model;
  }
}

function estimateCostUsd(model: string, inputTokens: number, outputTokens: number, authMethod: AIAuthMethod): number {
  // Flat CLI subscription sessions do not incur direct API token spend
  if (authMethod === "cli_oauth") return 0;
  const inputRatePerM = model.includes("opus") ? 15 : model.includes("haiku") ? 0.8 : model.includes("gemini") ? 1.25 : 3;
  const outputRatePerM = model.includes("opus") ? 75 : model.includes("haiku") ? 4 : model.includes("gemini") ? 5 : 15;
  return Number(((inputTokens / 1_000_000) * inputRatePerM + (outputTokens / 1_000_000) * outputRatePerM).toFixed(5));
}

function isPlaceholderKey(key: string): boolean {
  const k = key.trim();
  return k.length < 20 || k.startsWith("seeded-") || k.includes("••") || k.includes("...");
}

function describeProviderError(err: unknown): string {
  const e = err as { status?: number; message?: string };
  const msg = redactSecrets(String(e?.message ?? err)).slice(0, 400);
  return e?.status ? `HTTP ${e.status}: ${msg}` : msg;
}

/**
 * Unified AI Gateway (`executeModelCall`).
 * 1. Enforces workspace emergency pause & monthly API budget caps (80% warning, 100% auto-pause) BEFORE execution.
 * 2. Decrypts the workspace's tenant-bound API key (or CLI OAuth session metadata) in memory only.
 * 3. Calls Anthropic, OpenAI, or Google SDKs with a live API key, or runs the installed CLI runtime.
 * 4. Persists real token, cost, auth_method (`api_key` vs `cli_oauth`), and latency metrics into `usage_logs`.
 *
 * Never returns synthetic text: if no provider is connected or the provider call fails, throws `AIGatewayError`.
 */
export async function executeModelCall(input: ModelCallInput): Promise<ModelCallResult> {
  const startMs = Date.now();
  const tenant = withWorkspaceScope(input.workspaceId);
  const ws = await tenant.workspace.get();
  if (!ws) throw new Error("Workspace not found.");
  if (ws.companyPaused) {
    throw new Error("Workspace Emergency Off is active. Resume company operations before running models.");
  }

  const provider = resolveProvider(input.model);
  const conn = await tenant.providers.getByProvider(provider);

  if (!conn || !conn.encryptedSecret || conn.cliSessionStatus === "disconnected") {
    throw new AIGatewayError(
      "NO_PROVIDER_CONNECTED",
      provider,
      `No ${provider} provider is connected for this workspace (needed for model "${input.model}"). Connect an API key or CLI session in Settings → Providers.`
    );
  }

  const authMethod: AIAuthMethod = conn.authMethod;
  const wanted =
    input.preferredAuth === "api_key" ? "api_key" : input.preferredAuth === "cli_session" ? "cli_oauth" : null;
  if (wanted && wanted !== authMethod) {
    throw new AIGatewayError(
      "PROVIDER_AUTH_MISMATCH",
      provider,
      `Agent is configured to use ${wanted === "api_key" ? "an API key" : "a CLI session"} for ${provider}, but the workspace's ${provider} connection uses ${authMethod === "api_key" ? "an API key" : "a CLI session"}. Change the agent's credential source to "auto" or reconnect the provider.`
    );
  }

  // Pre-execution budget enforcement (80% warning, 100% auto-pause for metered API key spend)
  let budgetWarning80Pct = false;
  if (authMethod === "api_key") {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const monthLogs = await tenant.usageLogs.list({ since: monthStart, authMethod: "api_key" });
    const mtdApiSpendUsd = monthLogs.reduce((sum, l) => sum + l.costUsd, 0);
    if (mtdApiSpendUsd >= ws.monthlyBudgetUsd) {
      await tenant.workspace.update({ companyPaused: true });
      await tenant.alerts.insert({
        agentId: input.agentId,
        severity: "critical",
        category: "budget_limit",
        title: "100% Monthly API Budget Reached — Auto-Pause Activated",
        description: `Direct API spend ($${mtdApiSpendUsd.toFixed(2)}) reached monthly cap ($${ws.monthlyBudgetUsd}).`,
        resolved: false,
      });
      await tenant.auditLogs.insert({
        actor: "AI Gateway Budget Guard",
        action: "AUTO_PAUSE_BUDGET_100",
        target: ws.name,
        metadata: { mtdApiSpendUsd, monthlyBudgetUsd: ws.monthlyBudgetUsd },
      });
      throw new Error(`Monthly API budget limit ($${ws.monthlyBudgetUsd}) reached. Workspace auto-paused.`);
    }
    if (mtdApiSpendUsd >= ws.monthlyBudgetUsd * 0.8) {
      budgetWarning80Pct = true;
    }
  }

  // Progressive Disclosure: inject lightweight skill summaries into Layer 3
  const skillIndex = input.skipSkillIndex
    ? ""
    : await getAgentProgressiveSkillIndex(input.workspaceId, input.agentId).catch(() => "");
  const safeSystem = redactSecrets(`${input.systemPrompt}${skillIndex}`);
  const safeUser = redactSecrets(input.userMessage);
  const safeHistory = normalizeHistory(input.history).map((t) => ({ role: t.role, content: redactSecrets(t.content) }));
  const maxTokens = Math.max(64, input.maxTokens ?? 1024);
  const apiModel = resolveApiModelId(input.model);
  const images = (input.images ?? []).slice(0, 8);

  let responseText = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let tokensEstimated = false;

  const fail = async (code: AIGatewayErrorCode, message: string): Promise<never> => {
    await tenant.auditLogs
      .insert({
        actor: input.actor,
        action: `AI_GATEWAY_CALL_FAILED:${authMethod.toUpperCase()}`,
        target: `${provider}/${input.model}`,
        metadata: { agentId: input.agentId, code, error: message.slice(0, 400) },
      })
      .catch(() => {});
    throw new AIGatewayError(code, provider, message);
  };

  if (authMethod === "api_key") {
    const decryptedKey = decryptSecret(conn.encryptedSecret, input.workspaceId);
    if (isPlaceholderKey(decryptedKey)) {
      await fail(
        "PROVIDER_KEY_INVALID",
        `The stored ${provider} API key is a placeholder, not a real key. Re-enter a valid key in Settings → Providers.`
      );
    }
    try {
      if (provider === "anthropic") {
        const client = new Anthropic({ apiKey: decryptedKey });
        const userContent: Anthropic.MessageParam["content"] = images.length
          ? [
              ...images.map((img) => ({
                type: "image" as const,
                source: {
                  type: "base64" as const,
                  media_type: img.mediaType as "image/png" | "image/jpeg" | "image/webp" | "image/gif",
                  data: img.base64,
                },
              })),
              { type: "text" as const, text: safeUser },
            ]
          : safeUser;
        const msg = await client.messages.create({
          model: apiModel,
          max_tokens: maxTokens,
          system: safeSystem,
          messages: [...safeHistory, { role: "user", content: userContent }],
        });
        responseText = msg.content
          .filter((b) => b.type === "text")
          .map((b) => (b.type === "text" ? b.text : ""))
          .join("");
        inputTokens = msg.usage.input_tokens;
        outputTokens = msg.usage.output_tokens;
        cachedTokens = msg.usage.cache_read_input_tokens ?? 0;
      } else if (provider === "openai") {
        const client = new OpenAI({ apiKey: decryptedKey });
        const res = await client.chat.completions.create({
          model: apiModel,
          max_completion_tokens: maxTokens,
          messages: [
            { role: "system", content: safeSystem },
            ...safeHistory,
            images.length
              ? {
                  role: "user" as const,
                  content: [
                    { type: "text" as const, text: safeUser },
                    ...images.map((img) => ({
                      type: "image_url" as const,
                      image_url: { url: `data:${img.mediaType};base64,${img.base64}` },
                    })),
                  ],
                }
              : { role: "user" as const, content: safeUser },
          ],
        });
        responseText = res.choices[0]?.message?.content ?? "";
        inputTokens = res.usage?.prompt_tokens ?? 0;
        outputTokens = res.usage?.completion_tokens ?? 0;
        cachedTokens = res.usage?.prompt_tokens_details?.cached_tokens ?? 0;
      } else if (provider === "google") {
        const ai = new GoogleGenAI({ apiKey: decryptedKey });
        const res = await ai.models.generateContent({
          model: apiModel,
          contents: [
            ...safeHistory.map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })),
            {
              role: "user",
              parts: [
                ...images.map((img) => ({ inlineData: { mimeType: img.mediaType, data: img.base64 } })),
                { text: safeUser },
              ],
            },
          ],
          config: { systemInstruction: safeSystem, maxOutputTokens: maxTokens },
        });
        responseText = res.text ?? "";
        inputTokens = res.usageMetadata?.promptTokenCount ?? 0;
        outputTokens = res.usageMetadata?.candidatesTokenCount ?? 0;
        cachedTokens = res.usageMetadata?.cachedContentTokenCount ?? 0;
      } else {
        await fail("NO_PROVIDER_CONNECTED", `Provider "${provider}" is not a text-generation provider.`);
      }
    } catch (err) {
      if (err instanceof AIGatewayError) throw err;
      await fail("PROVIDER_CALL_FAILED", `${provider} API call failed (${apiModel}): ${describeProviderError(err)}`);
    }
  } else {
    // CLI subscription runtime: runs the official CLI (`claude`, `codex`, `gemini`) headlessly with THIS
    // workspace's own signed-in session in its isolated CLI home. The server's own CLI login is never used.
    const discontinued = provider === "anthropic" || provider === "openai" || provider === "google" ? CLI_DISCONTINUED[provider] : undefined;
    if (discontinued) {
      return await fail("CLI_SESSION_EXPIRED", discontinued);
    }
    let cliMeta: ReturnType<typeof decryptCliSessionMetadata>;
    try {
      cliMeta = decryptCliSessionMetadata(conn.encryptedSecret, input.workspaceId);
    } catch {
      return await fail("CLI_SESSION_EXPIRED", `Stored ${provider} CLI session could not be decrypted. Sign in again in Settings -> AI Providers.`);
    }
    if (cliMeta.kind !== "workspace") {
      await fail(
        "CLI_SESSION_EXPIRED",
        `The ${provider} CLI connection was linked to the server's own login, which is no longer allowed. Sign in with your own subscription in Settings -> AI Providers.`
      );
    }
    if (cliMeta.expires_at && Date.parse(cliMeta.expires_at) <= Date.now()) {
      await fail(
        "CLI_SESSION_EXPIRED",
        `CLI OAuth session for ${provider} has expired. Sign in again in Settings -> AI Providers.`
      );
    }

    // Claude gets the system prompt as a real --system-prompt; the other CLIs get it prepended.
    const transcript = safeHistory.length
      ? `Conversation so far (oldest first):\n${safeHistory
          .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`)
          .join("\n\n")}\n\nThe user's new message (reply to this, using the conversation above as context):\n${safeUser}`
      : safeUser;
    const combinedPrompt = `${safeSystem}\n\n${transcript}`;
    const cli =
      provider === "anthropic" || provider === "openai" || provider === "google"
        ? await runWorkspaceCli({
            workspaceId: input.workspaceId,
            provider,
            meta: cliMeta,
            prompt: transcript,
            systemPrompt: safeSystem,
            model: provider === "anthropic" && apiModel.startsWith("claude-") ? apiModel : undefined,
            images,
            timeoutMs: input.cliTimeoutMs ?? 120_000,
          })
        : ({ ok: false, error: `${provider} has no CLI runtime.` } as const);
    if (!cli.ok) {
      await fail("PROVIDER_CALL_FAILED", cli.error);
    } else {
      responseText = cli.text;
      // CLIs do not report token usage; estimate from characters and flag it as estimated.
      inputTokens = Math.ceil(combinedPrompt.length / 4);
      outputTokens = Math.ceil(cli.text.length / 4);
      tokensEstimated = true;
    }
  }

  if (!responseText.trim()) {
    await fail("EMPTY_RESPONSE", `${provider} returned an empty response for model ${apiModel}.`);
  }

  const runtimeMs = Date.now() - startMs;
  const costUsd = estimateCostUsd(input.model, inputTokens, outputTokens, authMethod);

  await tenant.usageLogs.insert({
    agentId: input.agentId,
    departmentId: input.departmentId,
    authMethod,
    model: input.model,
    inputTokens,
    outputTokens,
    cachedTokens,
    costUsd,
    runtimeMs,
  });

  await tenant.auditLogs.insert({
    actor: input.actor,
    action: `AI_GATEWAY_CALL:${authMethod.toUpperCase()}`,
    target: `${provider}/${input.model}`,
    metadata: {
      agentId: input.agentId,
      apiModel,
      inputTokens,
      outputTokens,
      cachedTokens,
      costUsd,
      runtimeMs,
      tokensEstimated,
    },
  });

  return {
    text: responseText,
    provider,
    model: input.model,
    authMethod,
    inputTokens,
    outputTokens,
    cachedTokens,
    costUsd,
    runtimeMs,
    budgetWarning80Pct,
    liveSdkUsed: true,
    tokensEstimated,
  };
}

/** Renders an agent's 5-layer prompt config into a system prompt string. */
export function composeAgentSystemPrompt(cfg: {
  layer1Identity: string;
  layer2Purpose: string;
  layer3JobAndKpis: { job: string; kpis: string[] };
  layer4Boundaries: string[];
  layer5ToolsAndRuntime: string[];
}): string {
  const parts = [
    `Identity: ${cfg.layer1Identity}`,
    `Purpose: ${cfg.layer2Purpose}`,
    `Job: ${cfg.layer3JobAndKpis.job}`,
    cfg.layer3JobAndKpis.kpis.length ? `KPIs:\n${cfg.layer3JobAndKpis.kpis.map((k) => `- ${k}`).join("\n")}` : "",
    cfg.layer4Boundaries.length ? `Boundaries (must follow):\n${cfg.layer4Boundaries.map((b) => `- ${b}`).join("\n")}` : "",
    cfg.layer5ToolsAndRuntime.length ? `Tools & runtime:\n${cfg.layer5ToolsAndRuntime.map((t) => `- ${t}`).join("\n")}` : "",
  ];
  return parts.filter(Boolean).join("\n\n");
}
