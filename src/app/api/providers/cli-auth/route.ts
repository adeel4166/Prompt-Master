import { spawn } from "child_process";
import os from "os";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { computeCliBinaryHash, encryptCliSessionMetadata } from "@/lib/server/crypto";
import {
  HOST_CLI_AUTH_DISABLED_MESSAGE,
  buildCliChildEnv,
  detectCliBinary,
  getCliSpec,
  hostCliAuthAllowed,
  readHostCliSessionInfo,
  verifyHostCliSession,
} from "@/lib/server/provider-verify";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const cliAuthSchema = z.object({
  provider: z.enum(["anthropic", "openai", "google"]),
  action: z.enum(["check", "start_login", "verify"]),
});

/**
 * CLI subscription login.
 *
 * SECURITY: the claude / codex / gemini CLIs keep their OAuth login in the HOME directory of the OS
 * user running this server. On a shared host that is the operator's own account, so a tenant must
 * never be linked to it implicitly. Unless ALLOW_HOST_CLI_AUTH=true is set, this route:
 *  - `check`: reports only whether the binary is installed (never the host login state / email),
 *  - `start_login` / `verify`: refuse with 403.
 */
export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = cliAuthSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid CLI auth request" }, { status: 400 });
    }

    const { provider, action } = parsed.data;
    const spec = getCliSpec(provider);
    const allowed = hostCliAuthAllowed();
    const binary = await detectCliBinary(spec);
    const hostInfo = allowed ? readHostCliSessionInfo(spec) : null;

    const status = {
      installed: binary.installed,
      binaryPath: binary.binaryPath,
      version: binary.version,
      hostCliAuthAllowed: allowed,
      // Credential files present on the host — only disclosed when the operator opted in.
      authenticated: Boolean(hostInfo?.credentialsPresent),
      credDetected: Boolean(hostInfo?.credentialsPresent),
      detectedAccountEmail: hostInfo?.accountEmail ?? null,
      installCmd: spec.installCmd,
      loginCmdDisplay: spec.loginCmdDisplay,
    };

    if (action === "check") {
      return NextResponse.json({
        ok: true,
        provider,
        ...status,
        ...(allowed ? {} : { notice: HOST_CLI_AUTH_DISABLED_MESSAGE }),
      });
    }

    if (!allowed) {
      return NextResponse.json({ ok: false, provider, ...status, error: HOST_CLI_AUTH_DISABLED_MESSAGE }, { status: 403 });
    }

    if (!status.installed) {
      return NextResponse.json(
        {
          ok: false,
          provider,
          ...status,
          terminalOutput: `Command '${spec.binary}' not found on this server.\nInstall it first with:\n  ${spec.installCmd}`,
          error: `${spec.binary} CLI is not installed on this machine. Run "${spec.installCmd}" first.`,
        },
        { status: 400 }
      );
    }

    if (action === "start_login") {
      if (process.platform === "win32") {
        return NextResponse.json(
          {
            ok: false,
            provider,
            ...status,
            error: `Run "${spec.loginCmdDisplay}" in a terminal on the server, then click Verify.`,
          },
          { status: 400 }
        );
      }

      // Start the real login command and capture its first output (auth URL / device code).
      const output = await new Promise<{ text: string; authUrl: string | null; deviceCode: string | null; exitCode: number | null; spawnError: string | null }>((resolve) => {
        let collected = "";
        let done = false;
        let exitCode: number | null = null;
        let spawnError: string | null = null;
        const finish = () => {
          if (done) return;
          done = true;
          const clean = collected.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "").trim();
          const urlMatch = clean.match(
            /https?:\/\/(?:accounts\.google\.com|claude\.ai|auth\.openai\.com|console\.anthropic\.com)[^\s"'<>]*/i
          );
          const codeMatch = clean.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/);
          resolve({
            text: clean,
            authUrl: urlMatch ? urlMatch[0] : null,
            deviceCode: codeMatch ? codeMatch[1] : null,
            exitCode,
            spawnError,
          });
        };

        try {
          const child = spawn(spec.binary, spec.loginArgs, {
            stdio: ["pipe", "pipe", "pipe"],
            cwd: os.tmpdir(),
            env: buildCliChildEnv(provider === "google" ? { GOOGLE_GENAI_USE_GCA: "true" } : {}),
          });
          child.stdout?.on("data", (d: Buffer) => {
            collected += d.toString("utf8");
          });
          child.stderr?.on("data", (d: Buffer) => {
            collected += d.toString("utf8");
          });
          child.on("close", (code) => {
            exitCode = code;
            finish();
          });
          child.on("error", (err) => {
            spawnError = err.message;
            finish();
          });
          setTimeout(finish, 6000);
          setTimeout(() => {
            try {
              child.kill();
            } catch {}
          }, 600_000);
        } catch (err) {
          spawnError = (err as Error).message;
          finish();
        }
      });

      if (output.spawnError) {
        return NextResponse.json(
          { ok: false, provider, ...status, error: `Failed to start ${spec.loginCmdDisplay}: ${output.spawnError}` },
          { status: 500 }
        );
      }
      if (!output.authUrl && !output.deviceCode && output.exitCode !== null && output.exitCode !== 0) {
        return NextResponse.json(
          {
            ok: false,
            provider,
            ...status,
            terminalOutput: output.text,
            error: `${spec.loginCmdDisplay} exited with code ${output.exitCode}.`,
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        ok: true,
        provider,
        ...status,
        terminalOutput: output.text || `${spec.loginCmdDisplay} is running but has not printed a login URL yet.`,
        authUrl: output.authUrl,
        deviceCode: output.deviceCode,
      });
    }

    // action === "verify": prove the CLI session works by running the real binary.
    if (!hostInfo?.credentialsPresent) {
      return NextResponse.json(
        {
          ok: false,
          provider,
          ...status,
          error: `No ${spec.binary} CLI credentials found on this server. Run "${spec.loginCmdDisplay}" and sign in, then verify again.`,
        },
        { status: 400 }
      );
    }

    const check = await verifyHostCliSession(spec);
    if (!check.ok) {
      return NextResponse.json({ ok: false, provider, ...status, error: check.error }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const encryptedSecret = encryptCliSessionMetadata(
      {
        session_id: `cli-${provider}-${Date.now()}`,
        account_email: hostInfo.accountEmail ?? "",
        expires_at: "",
        cli_binary_hash: computeCliBinaryHash(provider, spec.binary),
        provider,
        subscription_plan: hostInfo.subscriptionPlan ?? undefined,
      },
      session.workspaceId
    );

    const saved = await tenant.providers.upsert({
      provider,
      authMethod: "cli_oauth",
      encryptedSecret,
      maskedPreview: `${spec.binary}${binary.version ? ` (${binary.version})` : ""}`.slice(0, 120),
      accountEmail: hostInfo.accountEmail,
      subscriptionPlan: hostInfo.subscriptionPlan,
      cliSessionStatus: "connected",
      expiresAt: null,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "CLI_OAUTH_SESSION_VERIFIED",
      target: `${provider} (${spec.binary})`,
      metadata: { binaryPath: binary.binaryPath, version: binary.version, hostCliAuth: true },
    });

    return NextResponse.json({
      ok: true,
      provider,
      ...status,
      terminalOutput: check.output,
      connection: {
        id: saved.id,
        providerId: saved.provider,
        authMethod: saved.authMethod,
        status: saved.cliSessionStatus,
        apiKeyMasked: saved.maskedPreview,
        accountEmail: saved.accountEmail,
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
