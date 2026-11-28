import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import type { AIAuthMethod, AIProviderId, ModelId } from "@/lib/types";
import { decryptCliSessionMetadata, decryptSecret } from "./crypto";
import { CLI_DISCONTINUED, runWorkspaceCli } from "./cli-sessions";
import { redactSecrets } from "./policy-engine";
import { getAgentProgressiveSkillIndex } from "./skills";
import { withWorkspaceScope } from "./tenant-db";
import { listPriceUsd } from "@/lib/model-pricing";
import { isConnected } from "./model-catalog";
import { getCachedQuota } from "./usage-quota";
import { normalizeRoutingRules } from "./usage-analytics";
import type { RoutingRulesJson } from "./schema";

/** Old dropdown values that the Codex CLI (ChatGPT login) does not accept; the CLI's own default is used instead. */
const LEGACY_OPENAI_ALIASES = new Set(["gpt-4.1", "gpt-5-codex"]);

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
  /** Project / task this call belongs to (shown in the usage ledger). */
  projectId?: string | null;
  taskId?: string | null;
  /** Task priority: drives complexity routing and keeps critical work off fallback models. */
  priority?: "low" | "medium" | "high" | "critical";
  /** Skip smart routing / auto-fallback (e.g. explicit model tests). */
  skipRouting?: boolean;
  /**
   * Receives the reply text live, as the provider writes it (API streaming / Claude CLI stream-json).
   * Runtimes that can't stream (Codex, Gemini CLI) never call it; the full text is still returned.
   */
  onDelta?: (text: string) => void;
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
  /** Original model when smart routing / auto-fallback / throttling switched models. */
  routedFrom?: string | null;
  routingReason?: string | null;
}

export type AIGatewayErrorCode =
  | "NO_PROVIDER_CONNECTED"
  | "PROVIDER_AUTH_MISMATCH"
  | "PROVIDER_KEY_INVALID"
  | "CLI_SESSION_EXPIRED"
  | "PROVIDER_CALL_FAILED"
  | "EMPTY_RESPONSE"
  | "TOKEN_LIMIT_REACHED";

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
  // Legacy aliases from the old hardcoded dropdown. Their dated model IDs are no longer offered by Anthropic,
  // so they map onto the current model of the same tier.
  switch (model) {
    case "claude-sonnet-4":
      return "claude-sonnet-4-6";
    case "claude-opus-4":
      return "claude-opus-4-6";
    case "claude-haiku-3.5":
      return "claude-haiku-4-5";
    case "gpt-5-codex":
      // gpt-5-codex is Responses-API only; chat completions uses gpt-5.
      return "gpt-5";
    default:
      return model;
  }
}

function estimateCostUsd(model: string, inputTokens: number, outputTokens: number, cachedTokens: number, authMethod: AIAuthMethod): number {
  // Flat CLI subscription sessions do not incur direct API token spend
  if (authMethod === "cli_oauth") return 0;
  return Number(listPriceUsd(model, inputTokens, outputTokens, cachedTokens).toFixed(5));
}

/* ------------------------------------------------------------------------------------------------
 * Smart routing, auto-fallback and hard token guardrails
 * ---------------------------------------------------------------------------------------------- */

const warnedToday = new Set<string>();

async function isProviderUsable(tenant: ReturnType<typeof withWorkspaceScope>, model: string): Promise<boolean> {
  const conn = await tenant.providers.getByProvider(resolveProvider(model));
  return isConnected(conn);
}

interface RoutingDecision {
  model: string;
  routedFrom: string | null;
  reason: string | null;
}

async function applyRoutingAndGuardrails(
  input: ModelCallInput,
  tenant: ReturnType<typeof withWorkspaceScope>,
  ws: { name: string; dailyTokenLimit: number; routingRulesJson?: RoutingRulesJson | null }
): Promise<RoutingDecision> {
  const rules = normalizeRoutingRules(ws.routingRulesJson);
  const critical = input.priority === "critical";
  let model = String(input.model);
  let reason: string | null = null;

  // 1. Hard token ceilings (company / department / agent): 75% warn, 90% throttle, 100% auto-pause.
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const todayLogs = await tenant.usageLogs.list({ since: startOfDay });
  const tok = (rows: typeof todayLogs) => rows.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0);
  const [agent, dept] = await Promise.all([
    tenant.agents.getById(input.agentId).catch(() => null),
    tenant.departments.getById(input.departmentId).catch(() => null),
  ]);
  const ceilings = [
    { scope: "Company", name: ws.name, used: tok(todayLogs), limit: ws.dailyTokenLimit },
    dept ? { scope: "Department", name: dept.name, used: tok(todayLogs.filter((u) => u.departmentId === dept.id)), limit: dept.dailyTokenLimit } : null,
    agent ? { scope: "Agent", name: agent.name, used: tok(todayLogs.filter((u) => u.agentId === agent.id)), limit: agent.dailyTokenLimit } : null,
  ].filter((c): c is { scope: string; name: string; used: number; limit: number } => Boolean(c && c.limit > 0));

  let throttled = false;
  const day = startOfDay.toISOString().slice(0, 10);
  for (const c of ceilings) {
    const pct = (c.used / c.limit) * 100;
    if (pct >= 100) {
      const key = `${input.workspaceId}:${c.scope}:${c.name}:${day}:100`;
      if (!warnedToday.has(key)) {
        warnedToday.add(key);
        await tenant.alerts
          .insert({
            agentId: agent?.id ?? null,
            severity: "critical",
            category: "token_limit",
            title: `${c.scope} daily token limit reached — runs paused`,
            description: `${c.scope} "${c.name}" used ${c.used.toLocaleString()} of ${c.limit.toLocaleString()} tokens today. New model runs are paused until the limit resets at 00:00 UTC or is raised in Usage & Costs.`,
            resolved: false,
          })
          .catch(() => {});
      }
      throw new AIGatewayError(
        "TOKEN_LIMIT_REACHED",
        resolveProvider(model),
        `${c.scope} "${c.name}" reached its daily token limit (${c.used.toLocaleString()} / ${c.limit.toLocaleString()}). Runs are auto-paused until 00:00 UTC — raise the limit in Usage & Costs to continue.`
      );
    }
    if (pct >= 90) throttled = true;
    if (pct >= 75) {
      const key = `${input.workspaceId}:${c.scope}:${c.name}:${day}:75`;
      if (!warnedToday.has(key)) {
        warnedToday.add(key);
        await tenant.alerts
          .insert({
            agentId: agent?.id ?? null,
            severity: "warning",
            category: "token_limit",
            title: `${c.scope} at ${Math.floor(pct)}% of daily token limit`,
            description: `${c.scope} "${c.name}" used ${c.used.toLocaleString()} of ${c.limit.toLocaleString()} tokens today. At 90% non-critical work moves to the fallback model; at 100% runs pause.`,
            resolved: false,
          })
          .catch(() => {});
      }
    }
  }
  if (warnedToday.size > 5000) warnedToday.clear();

  if (input.skipRouting) return { model, routedFrom: null, reason: null };

  // 2. Task-complexity routing.
  if (rules.complexityRouting.enabled && input.priority) {
    const target =
      input.priority === "critical" || input.priority === "high" ? rules.complexityRouting.complexModel : rules.complexityRouting.simpleModel;
    if (target && target !== model && (await isProviderUsable(tenant, target))) {
      reason = `Complexity routing (${input.priority} priority)`;
      model = target;
    }
  }

  // 3. Auto-fallback when the primary provider's 5H plan window is nearly used up, or when a token ceiling is at 90%.
  const fb = rules.autoFallback;
  if (fb.enabled && fb.fallbackModel && fb.fallbackModel !== model && !(fb.exemptCritical && critical)) {
    const primary = resolveProvider(model);
    let over = false;
    if (primary === "anthropic" || primary === "openai" || primary === "google") {
      const q = await getCachedQuota(input.workspaceId, primary).catch(() => null);
      const used = q?.status === "ok" ? q.fiveHour?.utilization ?? 0 : 0;
      if (used >= fb.thresholdPct) {
        over = true;
        reason = `Auto-fallback: ${primary} 5H session at ${used}% (threshold ${fb.thresholdPct}%)`;
      }
    }
    if (!over && throttled) {
      over = true;
      reason = "Throttle: daily token ceiling above 90%";
    }
    if (over && (await isProviderUsable(tenant, fb.fallbackModel))) model = fb.fallbackModel;
    else if (over) reason = null;
  }

  return { model, routedFrom: model !== String(input.model) ? String(input.model) : null, reason: model !== String(input.model) ? reason : null };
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

  const routing = await applyRoutingAndGuardrails(input, tenant, ws as typeof ws & { routingRulesJson?: RoutingRulesJson | null });
  if (routing.routedFrom) {
    input = { ...input, model: routing.model };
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
    await tenant.usageLogs
      .insert({
        agentId: input.agentId,
        departmentId: input.departmentId,
        authMethod,
        model: input.model,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: 0,
        runtimeMs: Date.now() - startMs,
        projectId: input.projectId ?? null,
        taskId: input.taskId ?? null,
        status: "failed",
        errorCode: code,
        routedFrom: routing.routedFrom,
      })
      .catch(() => {});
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
        const params = {
          model: apiModel,
          max_tokens: maxTokens,
          system: safeSystem,
          messages: [...safeHistory, { role: "user" as const, content: userContent }],
        };
        let msg: Anthropic.Message;
        if (input.onDelta) {
          const onDelta = input.onDelta;
          const stream = client.messages.stream(params);
          stream.on("text", (t: string) => onDelta(t));
          msg = await stream.finalMessage();
        } else {
          msg = await client.messages.create(params);
        }
        responseText = msg.content
          .filter((b) => b.type === "text")
          .map((b) => (b.type === "text" ? b.text : ""))
          .join("");
        inputTokens = msg.usage.input_tokens;
        outputTokens = msg.usage.output_tokens;
        cachedTokens = msg.usage.cache_read_input_tokens ?? 0;
      } else if (provider === "openai") {
        const client = new OpenAI({ apiKey: decryptedKey });
        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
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
        ];
        if (input.onDelta) {
          const stream = await client.chat.completions.create({
            model: apiModel,
            max_completion_tokens: maxTokens,
            messages,
            stream: true,
            stream_options: { include_usage: true },
          });
          for await (const chunk of stream) {
            const t = chunk.choices[0]?.delta?.content ?? "";
            if (t) {
              responseText += t;
              input.onDelta(t);
            }
            if (chunk.usage) {
              inputTokens = chunk.usage.prompt_tokens ?? 0;
              outputTokens = chunk.usage.completion_tokens ?? 0;
              cachedTokens = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
            }
          }
        } else {
          const res = await client.chat.completions.create({ model: apiModel, max_completion_tokens: maxTokens, messages });
          responseText = res.choices[0]?.message?.content ?? "";
          inputTokens = res.usage?.prompt_tokens ?? 0;
          outputTokens = res.usage?.completion_tokens ?? 0;
          cachedTokens = res.usage?.prompt_tokens_details?.cached_tokens ?? 0;
        }
      } else if (provider === "google") {
        const ai = new GoogleGenAI({ apiKey: decryptedKey });
        const req = {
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
        };
        if (input.onDelta) {
          const stream = await ai.models.generateContentStream(req);
          for await (const chunk of stream) {
            const t = chunk.text ?? "";
            if (t) {
              responseText += t;
              input.onDelta(t);
            }
            if (chunk.usageMetadata) {
              inputTokens = chunk.usageMetadata.promptTokenCount ?? inputTokens;
              outputTokens = chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
              cachedTokens = chunk.usageMetadata.cachedContentTokenCount ?? cachedTokens;
            }
          }
        } else {
          const res = await ai.models.generateContent(req);
          responseText = res.text ?? "";
          inputTokens = res.usageMetadata?.promptTokenCount ?? 0;
          outputTokens = res.usageMetadata?.candidatesTokenCount ?? 0;
          cachedTokens = res.usageMetadata?.cachedContentTokenCount ?? 0;
        }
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
            model:
              provider === "anthropic" && apiModel.startsWith("claude-")
                ? apiModel
                : provider === "openai" && !LEGACY_OPENAI_ALIASES.has(String(input.model))
                ? apiModel
                : undefined,
            images,
            timeoutMs: input.cliTimeoutMs ?? 120_000,
            onDelta: input.onDelta,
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
  const costUsd = estimateCostUsd(apiModel, inputTokens, outputTokens, cachedTokens, authMethod);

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
    projectId: input.projectId ?? null,
    taskId: input.taskId ?? null,
    status: "ok",
    errorCode: null,
    routedFrom: routing.routedFrom,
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
    routedFrom: routing.routedFrom,
    routingReason: routing.reason,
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
