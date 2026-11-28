import { execFile, spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { promisify } from "util";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { computeCliBinaryHash, encryptCliSessionMetadata } from "@/lib/server/crypto";
import { withWorkspaceScope } from "@/lib/server/tenant-db";

const execFileAsync = promisify(execFile);

const cliAuthSchema = z.object({
  provider: z.enum(["anthropic", "openai", "google"]),
  action: z.enum(["check", "start_login", "verify"]),
});

interface CliSpec {
  binary: string;
  installCmd: string;
  loginArgs: string[];
  loginCmdDisplay: string;
  credPaths: string[];
  defaultPlan: string;
}

function getCliSpec(provider: "anthropic" | "openai" | "google"): CliSpec {
  const home = os.homedir();
  if (provider === "anthropic") {
    return {
      binary: "claude",
      installCmd: "npm install -g @anthropic-ai/claude-code",
      loginArgs: ["login"],
      loginCmdDisplay: "claude login",
      credPaths: [
        path.join(home, ".claude", ".credentials.json"),
        path.join(home, ".claude.json"),
      ],
      defaultPlan: "Claude Code CLI Subscription",
    };
  }
  if (provider === "openai") {
    return {
      binary: "codex",
      installCmd: "npm install -g @openai/codex",
      loginArgs: ["login", "--device-auth"],
      loginCmdDisplay: "codex login --device-auth",
      credPaths: [
        path.join(home, ".codex", "auth.json"),
        path.join(home, ".config", "codex", "auth.json"),
      ],
      defaultPlan: "OpenAI Codex CLI Subscription",
    };
  }
  return {
    binary: "gemini",
    installCmd: "npm install -g @google/gemini-cli",
    loginArgs: [],
    loginCmdDisplay: "gemini",
    credPaths: [
      path.join(home, ".gemini", "oauth_creds.json"),
      path.join(home, ".gemini", "google_accounts.json"),
      path.join(home, ".config", "gemini", "oauth_creds.json"),
    ],
    defaultPlan: "Google Gemini CLI Subscription",
  };
}

async function detectCliStatus(spec: CliSpec) {
  const isWin = process.platform === "win32";
  let binaryPath: string | null = null;
  let version: string | null = null;

  try {
    const { stdout } = await execFileAsync(isWin ? "where" : "which", [spec.binary], {
      timeout: 3000,
    });
    binaryPath = stdout.split(/\r?\n/)[0]?.trim() || null;
  } catch {
    binaryPath = null;
  }

  if (binaryPath) {
    try {
      const { stdout } = await execFileAsync(spec.binary, ["--version"], {
        timeout: 4000,
        shell: isWin,
      });
      version = stdout.trim().split(/\r?\n/)[0] || "installed";
    } catch {
      version = "installed";
    }
  }

  const foundCredPath = spec.credPaths.find((p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).size > 2;
    } catch {
      return false;
    }
  });

  // Try to read the actual logged-in CLI account email from local credential metadata (e.g. ~/.gemini/google_accounts.json)
  let detectedAccountEmail: string | null = null;
  try {
    const accountsFile = path.join(os.homedir(), ".gemini", "google_accounts.json");
    if (spec.binary === "gemini" && fs.existsSync(accountsFile)) {
      const parsed = JSON.parse(fs.readFileSync(accountsFile, "utf8")) as { active?: string };
      if (parsed?.active) detectedAccountEmail = parsed.active;
    }
  } catch {
    // ignore
  }

  return {
    installed: Boolean(binaryPath),
    binaryPath,
    version,
    authenticated: Boolean(foundCredPath),
    credDetected: Boolean(foundCredPath),
    detectedAccountEmail,
    installCmd: spec.installCmd,
    loginCmdDisplay: spec.loginCmdDisplay,
  };
}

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
    const status = await detectCliStatus(spec);

    if (action === "check") {
      return NextResponse.json({ ok: true, provider, ...status });
    }

    if (!status.installed) {
      return NextResponse.json(
        {
          ok: false,
          provider,
          ...status,
          terminalOutput: `Command '${spec.binary}' not found on this server/sandbox.\nInstall it first with:\n  ${spec.installCmd}`,
          error: `${spec.binary} CLI is not installed on this machine. Run "${spec.installCmd}" first.`,
        },
        { status: 400 }
      );
    }

    if (action === "start_login") {
      // On Windows, interactive CLIs (claude, codex, gemini) require a real interactive TTY console
      // so OAuth menus, /auth, and browser redirects work cleanly. Launch a real terminal window!
      if (process.platform === "win32") {
        const winCmd =
          provider === "google"
            ? "set GOOGLE_GENAI_USE_GCA=true && set GEMINI_CLI_TRUST_WORKSPACE=true && gemini"
            : spec.loginCmdDisplay;
        try {
          const child = spawn("cmd.exe", ["/c", "start", `Prompt Master - ${spec.binary.toUpperCase()} Login`, "cmd.exe", "/k", winCmd], {
            detached: true,
            stdio: "ignore",
          });
          child.unref();
        } catch {
          // ignore
        }
        return NextResponse.json({
          ok: true,
          provider,
          ...status,
          terminalOutput: status.authenticated
            ? `Opened interactive ${spec.binary} terminal window on your desktop.\nAlready signed in${status.detectedAccountEmail ? ` as ${status.detectedAccountEmail}` : ""}. Type /auth inside the terminal to switch accounts, or click "Verify & Link" below to connect now.`
            : `Opened interactive ${spec.binary} terminal window on your desktop.\nComplete login in the terminal/browser window, then click "Re-check" → "Verify & Link" below.`,
          authUrl: null,
          deviceCode: null,
        });
      }

      // Linux / macOS non-Windows fallback: spawn with piped stdin
      const output = await new Promise<{ text: string; authUrl: string | null; deviceCode: string | null }>((resolve) => {
        let collected = "";
        let done = false;
        let confirmedPrompt = false;
        const finish = () => {
          if (done) return;
          done = true;
          const clean = collected.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "").trim();
          const urlMatch = clean.match(
            /https?:\/\/(?:accounts\.google\.com|claude\.ai|auth\.openai\.com|console\.anthropic\.com)[^\s"'<>]*/i
          );
          const codeMatch = clean.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/);
          resolve({
            text:
              clean ||
              `Launched '${spec.loginCmdDisplay}'. Complete sign-in in your browser, then click "Re-check" → "Verify & Link".`,
            authUrl: urlMatch ? urlMatch[0] : null,
            deviceCode: codeMatch ? codeMatch[1] : null,
          });
        };

        try {
          const child = spawn(spec.binary, spec.loginArgs, {
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              ...process.env,
              ...(provider === "google"
                ? { GOOGLE_GENAI_USE_GCA: "true", GEMINI_CLI_TRUST_WORKSPACE: "true" }
                : {}),
            },
          });

          const onChunk = (d: Buffer) => {
            collected += d.toString("utf8");
            if (!confirmedPrompt && /\[Y\/n\]|continue\?/i.test(collected)) {
              confirmedPrompt = true;
              try {
                child.stdin?.write("y\n");
              } catch {}
            }
          };

          child.stdout?.on("data", onChunk);
          child.stderr?.on("data", onChunk);
          child.on("close", finish);
          child.on("error", finish);
          setTimeout(finish, 4500);
          setTimeout(() => {
            try {
              child.kill();
            } catch {}
          }, 120_000);
        } catch {
          finish();
        }
      });

      return NextResponse.json({
        ok: true,
        provider,
        ...status,
        terminalOutput: output.text,
        authUrl: output.authUrl,
        deviceCode: output.deviceCode,
      });
    }

    // action === "verify"
    if (!status.authenticated) {
      return NextResponse.json(
        {
          ok: false,
          provider,
          ...status,
          error: `No active ${spec.binary} CLI credentials detected on this server yet. Run "${spec.loginCmdDisplay}" in your terminal and sign in, then click Verify again.`,
        },
        { status: 400 }
      );
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const expiresAt = new Date(Date.now() + 90 * 86_400_000);
    const cliHash = computeCliBinaryHash(provider, spec.binary);
    const resolvedEmail = status.detectedAccountEmail || session.email;
    const encryptedSecret = encryptCliSessionMetadata(
      {
        session_id: `cli-${provider}-${Date.now()}`,
        account_email: resolvedEmail,
        expires_at: expiresAt.toISOString(),
        cli_binary_hash: cliHash,
        provider,
        subscription_plan: spec.defaultPlan,
      },
      session.workspaceId
    );

    const saved = await tenant.providers.upsert({
      provider,
      authMethod: "cli_oauth",
      encryptedSecret,
      maskedPreview: `${spec.binary} (${status.version || "verified"})`,
      accountEmail: resolvedEmail,
      subscriptionPlan: spec.defaultPlan,
      cliSessionStatus: "connected",
      expiresAt,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "CLI_OAUTH_SESSION_VERIFIED",
      target: `${provider} (${spec.binary})`,
      metadata: { binaryPath: status.binaryPath, version: status.version },
    });

    return NextResponse.json({
      ok: true,
      provider,
      ...status,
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
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
