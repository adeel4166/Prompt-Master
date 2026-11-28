import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/server/auth";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { ONBOARDING_TEMPLATES } from "@/lib/blueprints";
import { errorResponse } from "@/lib/server/http-errors";
import { isModelAvailable } from "@/lib/server/model-catalog";
import { resolveJarvisModel } from "@/lib/server/jarvis-ceo";

const customAgentSchema = z.object({
  name: z.string().min(1).max(120),
  role: z.string().min(1).max(120),
  purpose: z.string().min(1).max(500).default("Deliver scoped engineering tasks."),
  job: z.string().min(1).max(500).default("Write clean tested code and open PRs."),
  model: z.string().default("claude-sonnet-4-6"),
  credentialSource: z.enum(["auto", "api_key", "cli_session"]).default("auto"),
});

const customDepartmentSchema = z.object({
  name: z.string().min(1).max(120),
  purpose: z.string().min(1).max(500),
  agents: z.array(customAgentSchema).default([]),
});

const onboardingSchema = z.object({
  companyName: z.string().min(1).max(120),
  githubOrg: z.string().max(120).optional().default(""),
  template: z.enum(["Web Agency", "App Studio", "Startup"]).default("Startup"),
  setupMode: z.enum(["template", "custom", "blank"]).default("template"),
  customDepartments: z.array(customDepartmentSchema).optional().default([]),
  /** Model for the generated team, picked from the live catalog of connected providers. */
  defaultModel: z.string().trim().max(64).optional(),
});

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const body = await request.json();
    const parsed = onboardingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid onboarding data", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const teamModel =
      parsed.data.defaultModel && (await isModelAvailable(session.workspaceId, parsed.data.defaultModel).catch(() => false))
        ? parsed.data.defaultModel
        : (await resolveJarvisModel(session.workspaceId).catch(() => null))?.model ?? "claude-sonnet-4-6";

    const tenant = withWorkspaceScope(session.workspaceId);
    const updatedWs = await tenant.workspace.update({
      name: parsed.data.companyName.trim(),
      githubOrg: parsed.data.githubOrg.trim(),
      template: parsed.data.template,
      onboardingCompleted: true,
    });

    const colors = ["indigo", "emerald", "violet", "amber", "cyan", "teal"];

    if (parsed.data.setupMode === "custom" && parsed.data.customDepartments.length > 0) {
      for (const [idx, d] of parsed.data.customDepartments.entries()) {
        const deptId = `dept-${crypto.randomBytes(4).toString("hex")}`;
        await tenant.departments.create({
          id: deptId,
          name: d.name.trim(),
          purpose: d.purpose.trim(),
          paused: false,
          dailyTokenLimit: 1_000_000,
          monthlyBudgetUsd: 300,
          roomColor: colors[idx % colors.length],
        });

        for (const ag of d.agents) {
          const agentId = `ag-${crypto.randomBytes(4).toString("hex")}`;
          const promptConfig5Layer = {
            layer1Identity: `${ag.name} — ${ag.role}`,
            layer2Purpose: ag.purpose,
            layer3JobAndKpis: {
              job: ag.job,
              kpis: ["Zero TypeScript or lint errors", "All QA quality gates passing"],
            },
            layer4Boundaries: [
              "Never merge directly to main/master",
              "Never deploy production without owner Red 2FA approval",
            ],
            layer5ToolsAndRuntime: ["GitHub", "Terminal"],
          };

          await tenant.agents.create({
            id: agentId,
            departmentId: deptId,
            name: ag.name.trim(),
            role: ag.role.trim(),
            model: ag.model === "claude-sonnet-4-6" ? teamModel : ag.model,
            credentialSource: ag.credentialSource,
            level: "Senior",
            status: "idle",
            dailyTokenLimit: 500_000,
            score: null,
            promptConfig5Layer,
            memory: [],
          });

          await tenant.agentVersions.create({
            id: `${agentId}-v1`,
            agentId,
            version: "v1.0.0",
            summary: "Initial custom onboarding 5-layer brief",
            score: null,
            snapshotJson: { model: ag.model === "claude-sonnet-4-6" ? teamModel : ag.model, promptConfig5Layer },
            active: true,
          });

          await tenant.firewallPolicies.upsert({
            agentId,
            toolsAllow: ["GitHub", "Terminal", "read_file", "patch_file", "search_code", "run_tests", "exec_command"],
            toolsHold: ["git_merge_main", "deploy_staging", "modify_billing"],
            toolsDeny: ["rm_rf_root", "exfiltrate_secrets", "deploy_prod_unapproved"],
            domainAllowlist: ["github.com", "api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com"],
            stepsPerRun: 25,
            tokensPerRun: 120_000,
            runsPerHour: 30,
          });
        }
      }
    } else if (parsed.data.setupMode === "template") {
      const existingDepts = await tenant.departments.list();
      if (existingDepts.length === 0) {
        const tpl = ONBOARDING_TEMPLATES[parsed.data.template];
        for (const [idx, d] of tpl.departments.entries()) {
          const deptId = `dept-${crypto.randomBytes(4).toString("hex")}`;
          await tenant.departments.create({
            id: deptId,
            name: d.name,
            purpose: d.purpose,
            paused: false,
            dailyTokenLimit: 1_000_000,
            monthlyBudgetUsd: 300,
            roomColor: colors[idx % colors.length],
          });
          const agentId = `ag-${crypto.randomBytes(4).toString("hex")}`;
          const promptConfig5Layer = {
            layer1Identity: `${d.name} Lead Agent`,
            layer2Purpose: d.purpose,
            layer3JobAndKpis: {
              job: `Deliver production tasks for ${d.name}`,
              kpis: ["Zero TypeScript errors", ">= 90% test coverage"],
            },
            layer4Boundaries: ["Never merge to main without approval", "Never deploy prod without 2FA"],
            layer5ToolsAndRuntime: ["GitHub", "Terminal"],
          };
          await tenant.agents.create({
            id: agentId,
            departmentId: deptId,
            name: `${d.name} Lead`,
            role: `${d.name} Specialist`,
            model: teamModel,
            credentialSource: "auto",
            level: "Lead",
            status: "idle",
            dailyTokenLimit: 500_000,
            score: null,
            promptConfig5Layer,
            memory: [],
          });
          await tenant.agentVersions.create({
            id: `${agentId}-v1`,
            agentId,
            version: "v1.0.0",
            summary: "Initial template 5-layer brief",
            score: null,
            snapshotJson: { model: teamModel, promptConfig5Layer },
            active: true,
          });
          await tenant.firewallPolicies.upsert({
            agentId,
            toolsAllow: ["GitHub", "Terminal", "read_file", "patch_file", "search_code", "run_tests", "exec_command"],
            toolsHold: ["git_merge_main", "deploy_staging"],
            toolsDeny: ["rm_rf_root", "exfiltrate_secrets", "deploy_prod_unapproved"],
            domainAllowlist: ["github.com", "api.anthropic.com", "api.openai.com"],
            stepsPerRun: 25,
            tokensPerRun: 120_000,
            runsPerHour: 30,
          });
        }
      }
    }

    await tenant.auditLogs.insert({
      actor: session.name,
      action: "WORKSPACE_ONBOARDING_COMPLETED",
      target: updatedWs.name,
      metadata: {
        setupMode: parsed.data.setupMode,
        template: parsed.data.template,
        customDepartmentsCount: parsed.data.customDepartments.length,
        githubOrg: parsed.data.githubOrg,
      },
    });

    return NextResponse.json({ ok: true, workspace: updatedWs });
  } catch (err) {
    return errorResponse(err);
  }
}
