import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { enforceAgentQuota } from "@/lib/server/quota-guard";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const createAgentSchema = z.object({
  name: z.string().min(1).max(120),
  role: z.string().min(1).max(120),
  departmentId: z.string().min(1),
  model: z.string().min(2).max(64),
  level: z.enum(["Junior", "Senior", "Lead"]),
  credentialSource: z.enum(["auto", "api_key", "cli_session"]).optional().default("auto"),
  tokenLimit: z.number().int().min(50_000).max(50_000_000),
  tools: z.array(z.string()).default([]),
  brief: z.object({
    purpose: z.string().min(1),
    job: z.string().min(1),
    kpis: z.array(z.string()).default([]),
    boundaries: z.array(z.string()).default([]),
  }),
});

export async function GET() {
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch (e) {
    return errorResponse(e);
  }
  const tenant = withWorkspaceScope(session.workspaceId);
  const agents = await tenant.agents.list();
  return NextResponse.json({ agents });
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = createAgentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid agent payload", details: parsed.error.flatten() }, { status: 400 });
    }

    const tenant = withWorkspaceScope(session.workspaceId);
    const quota = await enforceAgentQuota(session.workspaceId);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.error, upgradeUrl: quota.upgradeUrl },
        { status: 402 }
      );
    }
    const agentId = `ag-${crypto.randomBytes(4).toString("hex")}`;
    const promptConfig5Layer = {
      layer1Identity: `${parsed.data.name} — ${parsed.data.role} (${parsed.data.level})`,
      layer2Purpose: parsed.data.brief.purpose,
      layer3JobAndKpis: { job: parsed.data.brief.job, kpis: parsed.data.brief.kpis },
      layer4Boundaries: parsed.data.brief.boundaries,
      layer5ToolsAndRuntime: parsed.data.tools,
    };

    const agent = await tenant.agents.create({
      id: agentId,
      departmentId: parsed.data.departmentId,
      name: parsed.data.name,
      role: parsed.data.role,
      model: parsed.data.model,
      credentialSource: parsed.data.credentialSource,
      level: parsed.data.level,
      status: "idle",
      dailyTokenLimit: parsed.data.tokenLimit,
      score: null,
      promptConfig5Layer,
      memory: [
        {
          id: `mem-${crypto.randomBytes(3).toString("hex")}`,
          key: "Brief initialized",
          value: parsed.data.brief.purpose,
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    await tenant.agentVersions.create({
      id: `${agentId}-v1`,
      agentId,
      version: "v1.0.0",
      summary: "Initial 5-layer brief & firewall configuration",
      score: null,
      snapshotJson: { model: parsed.data.model, promptConfig5Layer },
      active: true,
    });

    await tenant.firewallPolicies.upsert({
      agentId,
      toolsAllow: [...parsed.data.tools, "read_file", "patch_file", "search_code", "run_tests", "exec_command"],
      toolsHold: ["git_merge_main", "deploy_staging", "modify_billing"],
      toolsDeny: ["rm_rf_root", "exfiltrate_secrets", "deploy_prod_unapproved"],
      domainAllowlist: ["github.com", "api.anthropic.com", "api.openai.com"],
      stepsPerRun: 25,
      tokensPerRun: 120_000,
      runsPerHour: 30,
    });

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "AGENT_CREATED",
      target: `${agent.name} (${agent.model})`,
      metadata: { agentId, departmentId: agent.departmentId, credentialSource: agent.credentialSource },
    });

    return NextResponse.json({ ok: true, agent }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
