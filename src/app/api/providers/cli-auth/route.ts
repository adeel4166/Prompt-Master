import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import {
  computeCliBinaryHash,
  decryptCliSessionMetadata,
  encryptCliSessionMetadata,
  type CliSessionSecretPayload,
} from "@/lib/server/crypto";
import { detectCliBinary, getCliSpec } from "@/lib/server/provider-verify";
import {
  CLI_BINARY,
  CLI_DISCONTINUED,
  CLI_LOGIN_COMMAND,
  buildWorkspaceSessionMeta,
  cancelCliLogin,
  ensureWorkspaceCliHome,
  getCliLogin,
  getCliLoginView,
  hasCredFiles,
  isClaudeOauthToken,
  readWorkspaceAccountInfo,
  startCliLogin,
  submitCliLoginCode,
  verifyWorkspaceCli,
  wipeWorkspaceCliHome,
  type CliProvider,
} from "@/lib/server/cli-sessions";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";
import { syncProviderModelsInBackground } from "@/lib/server/model-catalog";
import { rateLimit, tooManyRequests } from "@/lib/server/rate-limit";

export const maxDuration = 300;

const cliAuthSchema = z.object({
  provider: z.enum(["anthropic", "openai", "google"]),
  action: z.enum(["check", "start_login", "submit_code", "poll", "save_token", "verify", "cancel"]),
  code: z.string().max(2048).optional(),
  token: z.string().max(512).optional(),
});

const PROVIDER_LABEL: Record<CliProvider, string> = {
  anthropic: "Claude",
  openai: "ChatGPT / Codex",
  google: "Google Gemini",
};

/**
 * Per-workspace CLI subscription login.
 *
 * Every workspace signs the official CLI in with its OWN subscription inside an isolated CLI home
 * (see lib/server/cli-sessions.ts). The server operator's own CLI login is never read or used.
 *
 * Actions:
 *  - check        installed CLI + this workspace's linked session + any sign-in in progress
 *  - start_login  start `claude setup-token` / `codex login --device-auth` / Gemini Google login
 *  - submit_code  (Claude, Gemini) pass the authorization code from the sign-in page to the CLI
 *  - poll         (Codex) check whether the device-code sign-in was approved
 *  - save_token   (Claude) link a token the user generated with `claude setup-token` on their own machine
 *  - verify       re-test the linked session with a real headless prompt
 *  - cancel       abort a sign-in in progress
 */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json().catch(() => null);
    const parsed = cliAuthSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid CLI auth request" }, { status: 400 });
    }
    const { provider, action } = parsed.data;
    const workspaceId = session.workspaceId;
    const tenant = withWorkspaceScope(workspaceId);
    const spec = getCliSpec(provider);
    const binary = await detectCliBinary(spec);

    if (action !== "check" && action !== "poll") {
      const retryAfter = rateLimit(`cli-auth:${workspaceId}`, 30, 10 * 60_000);
      if (retryAfter !== null) return tooManyRequests(retryAfter);
    }

    const existing = await tenant.providers.getByProvider(provider);
    const linked = Boolean(
      existing && existing.authMethod === "cli_oauth" && existing.encryptedSecret && existing.cliSessionStatus !== "disconnected"
    );

    const status = {
      installed: binary.installed,
      binaryPath: binary.binaryPath,
      version: binary.version,
      installCmd: spec.installCmd,
      loginCmdDisplay: CLI_LOGIN_COMMAND[provider],
      linked,
      authenticated: linked,
      accountEmail: linked ? existing?.accountEmail ?? null : null,
      subscriptionPlan: linked ? existing?.subscriptionPlan ?? null : null,
      supportsTokenPaste: provider === "anthropic",
      usesDeviceCode: provider === "openai",
      discontinued: CLI_DISCONTINUED[provider] ?? null,
    };

    const fail = (error: string, httpStatus = 400, extra: Record<string, unknown> = {}) =>
      NextResponse.json({ ok: false, provider, ...status, error, ...extra }, { status: httpStatus });

    /** Saves a verified workspace session and returns the API response. */
    const saveSession = async (meta: CliSessionSecretPayload, verifyOutput: string) => {
      const encryptedSecret = encryptCliSessionMetadata(meta, workspaceId);
      const preview =
        provider === "anthropic" && meta.oauth_token
          ? `claude setup-token …${meta.oauth_token.slice(-4)}`
          : `${spec.binary}${binary.version ? ` (${binary.version})` : ""}`;
      const saved = await tenant.providers.upsert({
        provider,
        authMethod: "cli_oauth",
        encryptedSecret,
        maskedPreview: preview.slice(0, 120),
        accountEmail: meta.account_email || null,
        subscriptionPlan: meta.subscription_plan ?? null,
        cliSessionStatus: "connected",
        expiresAt: meta.expires_at ? new Date(meta.expires_at) : null,
      });
      syncProviderModelsInBackground(workspaceId, provider);
      await tenant.auditLogs.insert({
        actor: session.name,
        action: "CLI_OAUTH_SESSION_LINKED",
        target: `${provider} (${spec.binary})`,
        metadata: { version: binary.version, isolatedWorkspaceSession: true, accountEmail: meta.account_email || null },
      });
      return NextResponse.json({
        ok: true,
        provider,
        ...status,
        linked: true,
        authenticated: true,
        accountEmail: saved.accountEmail,
        subscriptionPlan: saved.subscriptionPlan,
        state: "succeeded",
        pending: null,
        terminalOutput: `✔ ${PROVIDER_LABEL[provider]} CLI signed in for this workspace and verified with a live prompt.\n> ${verifyOutput.slice(0, 200)}`,
        connection: {
          id: saved.id,
          providerId: saved.provider,
          authMethod: saved.authMethod,
          status: saved.cliSessionStatus,
          apiKeyMasked: saved.maskedPreview,
          accountEmail: saved.accountEmail,
          subscriptionPlan: saved.subscriptionPlan,
        },
      });
    };

    // Vendor shut this CLI sign-in down: refuse new sign-ins, retire any stored session and its files.
    const discontinued = CLI_DISCONTINUED[provider];
    if (discontinued) {
      cancelCliLogin(workspaceId, provider);
      await wipeWorkspaceCliHome(workspaceId, provider);
      if (linked && existing) {
        await tenant.providers.upsert({
          provider,
          authMethod: "cli_oauth",
          encryptedSecret: existing.encryptedSecret,
          maskedPreview: existing.maskedPreview,
          accountEmail: existing.accountEmail,
          subscriptionPlan: existing.subscriptionPlan,
          cliSessionStatus: "disconnected",
          expiresAt: existing.expiresAt,
        });
      }
      const discontinuedStatus = { ...status, linked: false, authenticated: false, accountEmail: null, subscriptionPlan: null };
      if (action === "check" || action === "cancel") {
        return NextResponse.json({
          ok: true,
          provider,
          ...discontinuedStatus,
          pending: null,
          terminalOutput: `${PROVIDER_LABEL[provider]} CLI subscription sign-in is no longer available.\n${discontinued}`,
        });
      }
      return NextResponse.json({ ok: false, provider, ...discontinuedStatus, pending: null, error: discontinued }, { status: 410 });
    }

    if (action === "check") {
      const pending = getCliLoginView(workspaceId, provider);
      return NextResponse.json({
        ok: true,
        provider,
        ...status,
        pending,
        terminalOutput: binary.installed
          ? `${spec.binary} ${binary.version ?? ""} installed on server.\nThis workspace: ${
              linked
                ? `signed in${existing?.accountEmail ? ` as ${existing.accountEmail}` : ""}${
                    existing?.subscriptionPlan ? ` · ${existing.subscriptionPlan}` : ""
                  }`
                : "not signed in yet"
            }`
          : `${spec.binary} is not installed on this server.`,
      });
    }

    if (action === "cancel") {
      cancelCliLogin(workspaceId, provider);
      return NextResponse.json({ ok: true, provider, ...status, pending: null });
    }

    if (!binary.installed) {
      return fail(`${spec.binary} CLI is not installed on this server. Install it with: ${spec.installCmd}`, 503);
    }

    if (action === "start_login") {
      const view = await startCliLogin(workspaceId, provider);
      if (view.state === "failed") {
        return fail(view.error ?? "Could not start CLI sign-in.", 502, { pending: null, terminalOutput: view.terminalOutput });
      }
      await tenant.auditLogs.insert({
        actor: session.name,
        action: "CLI_OAUTH_LOGIN_STARTED",
        target: `${provider} (${spec.binary})`,
        metadata: { command: CLI_LOGIN_COMMAND[provider] },
      });
      return NextResponse.json({
        ok: true,
        provider,
        ...status,
        pending: view,
        state: view.state,
        authUrl: view.authUrl,
        deviceCode: view.deviceCode,
        needsCode: view.needsCode,
        terminalOutput: view.terminalOutput,
      });
    }

    if (action === "submit_code") {
      if (provider === "openai") {
        return fail("Codex uses a device code: approve it in the browser, nothing needs to be pasted here.");
      }
      if (!parsed.data.code?.trim()) return fail("Paste the authorization code from the sign-in page.");
      const result = await submitCliLoginCode(workspaceId, provider, parsed.data.code);
      if (!result.ok) return fail(result.error, 400, { pending: null });
      const meta = buildWorkspaceSessionMeta(provider, result.home, {
        oauthToken: result.oauthToken,
        account: readWorkspaceAccountInfo(provider, result.home),
        binaryHash: computeCliBinaryHash(provider, spec.binary),
      });
      const check = await verifyWorkspaceCli(workspaceId, provider, meta);
      if (!check.ok) return fail(`Signed in, but the live test prompt failed: ${check.error}`, 400, { pending: null });
      return saveSession(meta, check.text);
    }

    if (action === "poll") {
      const pending = getCliLogin(workspaceId, provider);
      if (!pending) return fail("No sign-in is in progress. Click “Sign in” again.", 404, { pending: null });
      if (pending.state === "failed") {
        const view = getCliLoginView(workspaceId, provider);
        cancelCliLogin(workspaceId, provider);
        return fail(view?.error ?? "Sign-in failed.", 400, { state: "failed", pending: null });
      }
      if (pending.state !== "verifying") {
        return NextResponse.json({ ok: true, provider, ...status, state: pending.state, pending: getCliLoginView(workspaceId, provider) });
      }
      // Device-code sign-in completed: verify and save once.
      const home = pending.home;
      pending.state = "succeeded";
      cancelCliLogin(workspaceId, provider);
      if (!hasCredFiles(provider, home)) return fail("Sign-in finished but no credentials were written. Start again.", 400, { pending: null });
      const meta = buildWorkspaceSessionMeta(provider, home, {
        account: readWorkspaceAccountInfo(provider, home),
        binaryHash: computeCliBinaryHash(provider, spec.binary),
      });
      const check = await verifyWorkspaceCli(workspaceId, provider, meta);
      if (!check.ok) return fail(`Signed in, but the live test prompt failed: ${check.error}`, 400, { pending: null });
      return saveSession(meta, check.text);
    }

    if (action === "save_token") {
      if (provider !== "anthropic") return fail("Only Claude supports pasting a `claude setup-token` token.");
      const token = (parsed.data.token ?? "").trim();
      if (!isClaudeOauthToken(token)) {
        return fail("That is not a Claude subscription token. Run `claude setup-token` and paste the token that starts with sk-ant-oat01-.");
      }
      cancelCliLogin(workspaceId, provider);
      const home = await ensureWorkspaceCliHome(workspaceId, provider);
      const meta = buildWorkspaceSessionMeta(provider, home, {
        oauthToken: token,
        account: readWorkspaceAccountInfo(provider, home),
        binaryHash: computeCliBinaryHash(provider, spec.binary),
      });
      const check = await verifyWorkspaceCli(workspaceId, provider, meta);
      if (!check.ok) return fail(`Claude rejected this token: ${check.error}`);
      return saveSession(meta, check.text);
    }

    // action === "verify": re-test the linked session with a real prompt.
    if (!existing || existing.authMethod !== "cli_oauth" || !existing.encryptedSecret) {
      return fail(`This workspace has no ${PROVIDER_LABEL[provider]} CLI session yet. Click “Sign in” first.`);
    }
    let meta: CliSessionSecretPayload;
    try {
      meta = decryptCliSessionMetadata(existing.encryptedSecret, workspaceId);
    } catch {
      return fail("Stored CLI session could not be decrypted. Sign in again.");
    }
    const check = await verifyWorkspaceCli(workspaceId, provider, meta);
    await tenant.providers.upsert({
      provider,
      authMethod: "cli_oauth",
      encryptedSecret: existing.encryptedSecret,
      maskedPreview: existing.maskedPreview,
      accountEmail: existing.accountEmail,
      subscriptionPlan: existing.subscriptionPlan,
      cliSessionStatus: check.ok ? "connected" : "disconnected",
      expiresAt: existing.expiresAt,
    });
    if (!check.ok) return fail(check.error, 400, { linked: false, authenticated: false });
    syncProviderModelsInBackground(workspaceId, provider);
    return NextResponse.json({
      ok: true,
      provider,
      ...status,
      linked: true,
      authenticated: true,
      terminalOutput: `✔ Live test prompt succeeded via ${CLI_BINARY[provider]}: ${check.text.slice(0, 200)}`,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
