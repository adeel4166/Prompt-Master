import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

// Load .env automatically when running `npm run db:seed`
const envPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

import { getMysqlDb, isMysqlConfigured } from "../src/lib/server/db";
import {
  agentConnectorPermissions,
  agents,
  agentVersions,
  aiProviderConnections,
  alerts,
  approvalRequests,
  auditLogs,
  departments,
  discordConnections,
  firewallPolicies,
  githubInstallations,
  goldenTasks,
  hrEvaluations,
  humanQuestions,
  knowledgeDocs,
  mcpConnectors,
  platformPlans,
  platformSettings,
  projects,
  projectTasks,
  sandboxRuns,
  trainingProposals,
  usageLogs,
  users,
  workspaceInvoices,
  workspaceMembers,
  workspaces,
  workspaceSkills,
} from "../src/lib/server/schema";
import { CURATED_STARTER_SKILLS } from "../src/lib/server/skills";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, SUPER_ADMIN_USER_ID, hashPassword } from "../src/lib/server/auth";
import { computeCliBinaryHash, encryptCliSessionMetadata, encryptSecret } from "../src/lib/server/crypto";
import { getInitialMockWorkspace } from "../src/lib/mock-data";

async function seed() {
  if (!isMysqlConfigured()) {
    console.error('DATABASE_URL must be set to a valid "mysql://..." URL before running db:seed.');
    process.exit(1);
  }
  const db = getMysqlDb()!;
  const mock = getInitialMockWorkspace();
  const existing = await db.select().from(workspaces).where(eq(workspaces.id, DEMO_WORKSPACE_ID)).limit(1);

  if (existing.length === 0) {
    const demoTotpSecret = process.env.DEMO_TOTP_SECRET || "JBSWY3DPEHPK3PXP";

    await db.insert(workspaces).values({
      id: DEMO_WORKSPACE_ID,
      name: mock.company.name,
      plan: mock.company.plan,
      companyPaused: mock.company.emergencyPaused,
      monthlyBudgetUsd: mock.company.monthlyBudgetUsd,
      dailyTokenLimit: mock.company.todayTokenLimit,
      storageUsedGb: mock.company.storageUsedGb,
      storageQuotaGb: mock.company.storageQuotaGb,
      githubOrg: mock.company.githubOrg,
      template: mock.company.template,
    });

    await db.insert(users).values({
      id: DEMO_USER_ID,
      name: "Alex Morgan",
      email: "alex@novacraft.ai",
      passwordHash: hashPassword("PromptMaster2026!"),
      totpSecretEncrypted: encryptSecret(demoTotpSecret, DEMO_WORKSPACE_ID),
      totpEnabled: true,
    });

    await db.insert(workspaceMembers).values({
      id: crypto.randomUUID(),
      workspaceId: DEMO_WORKSPACE_ID,
      userId: DEMO_USER_ID,
      role: "Owner",
    });

    for (const conn of mock.aiConnections) {
      const cliHash = computeCliBinaryHash(conn.providerId, conn.cliCommand);
      const expiresAt =
        conn.authMethod === "cli_oauth" ? new Date(Date.now() + 75 * 86_400_000) : null;
      await db.insert(aiProviderConnections).values({
        id: conn.id,
        workspaceId: DEMO_WORKSPACE_ID,
        provider: conn.providerId,
        authMethod: conn.authMethod,
        encryptedSecret:
          conn.authMethod === "cli_oauth"
            ? encryptCliSessionMetadata(
              {
                session_id: `sbx-demo-${conn.providerId}`,
                account_email: conn.accountEmail ?? "founder@novacraft.ai",
                expires_at: expiresAt!.toISOString(),
                cli_binary_hash: cliHash,
                provider: conn.providerId,
                subscription_plan: conn.subscriptionPlan,
              },
              DEMO_WORKSPACE_ID
            )
            : encryptSecret(`seeded-${conn.providerId}-key`, DEMO_WORKSPACE_ID),
        maskedPreview: conn.apiKeyMasked ?? null,
        accountEmail: conn.accountEmail ?? null,
        subscriptionPlan: conn.subscriptionPlan ?? null,
        cliSessionStatus: conn.status,
        expiresAt,
      });
    }

    for (const d of mock.departments) {
      await db.insert(departments).values({
        id: d.id,
        workspaceId: DEMO_WORKSPACE_ID,
        name: d.name,
        purpose: d.purpose,
        paused: d.paused,
        dailyTokenLimit: d.tokenLimit,
        monthlyBudgetUsd: d.monthlyBudgetUsd,
        roomColor: d.roomColor,
      });
    }

    for (const a of mock.agents) {
      const promptConfig5Layer = {
        layer1Identity: `${a.name} — ${a.role} (${a.level})`,
        layer2Purpose: a.brief.purpose,
        layer3JobAndKpis: { job: a.brief.job, kpis: a.brief.kpis },
        layer4Boundaries: a.brief.boundaries,
        layer5ToolsAndRuntime: a.tools,
      };
      await db.insert(agents).values({
        id: a.id,
        workspaceId: DEMO_WORKSPACE_ID,
        departmentId: a.departmentId,
        name: a.name,
        role: a.role,
        model: a.model,
        credentialSource: a.credentialSource,
        level: a.level,
        status: a.status,
        dailyTokenLimit: a.tokenLimit,
        score: a.score,
        promptConfig5Layer,
        memory: a.memory,
      });

      for (const [idx, v] of a.versions.entries()) {
        await db.insert(agentVersions).values({
          id: `${a.id}-ver-${idx + 1}`,
          workspaceId: DEMO_WORKSPACE_ID,
          agentId: a.id,
          version: v.version,
          summary: v.summary,
          score: v.score,
          snapshotJson: { model: a.model, promptConfig5Layer },
          active: v.active,
        });
      }

      await db.insert(firewallPolicies).values({
        id: `fw-${a.id}`,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: a.id,
        toolsAllow: [...a.tools, "read_file", "patch_file", "search_code", "run_tests", "exec_command"],
        toolsHold: ["git_merge_main", "deploy_staging", "modify_billing"],
        toolsDeny: ["rm_rf_root", "exfiltrate_secrets", "deploy_prod_unapproved"],
        domainAllowlist: ["github.com", "api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com"],
        stepsPerRun: 25,
        tokensPerRun: 120_000,
        runsPerHour: 30,
      });
    }

    for (const ap of mock.approvals) {
      await db.insert(approvalRequests).values({
        id: ap.id,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: ap.agentId,
        departmentId: ap.departmentId,
        title: ap.title,
        risk: ap.risk,
        status: ap.status,
        payload: {
          what: ap.what,
          why: ap.why,
          benefit: ap.benefit,
          riskDetail: ap.riskDetail,
          cost: ap.costEstimate,
          bundleGroup: ap.bundleGroup,
        },
        source: { evidence: ap.evidence, channel: "Dashboard" },
        twoFactorVerified: false,
        expiresAt: new Date(ap.expiresAt),
      });
    }

    for (const a of mock.agents.slice(0, 6)) {
      await db.insert(usageLogs).values({
        id: crypto.randomUUID(),
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: a.id,
        departmentId: a.departmentId,
        authMethod: a.credentialSource === "api_key" ? "api_key" : "cli_oauth",
        model: a.model,
        inputTokens: Math.round(a.tokensUsed * 0.7),
        outputTokens: Math.round(a.tokensUsed * 0.3),
        cachedTokens: Math.round(a.tokensUsed * 0.35),
        costUsd: a.credentialSource === "api_key" ? a.costTodayUsd : 0,
        runtimeMs: Math.round(a.runtimeHours * 3_600_000),
      });
    }

    for (const al of mock.alerts) {
      await db.insert(alerts).values({
        id: al.id,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: al.agentId ?? null,
        severity: al.severity,
        category: al.category,
        title: al.title,
        description: al.description,
        resolved: al.resolved,
      });
    }

    for (const au of mock.auditLog) {
      await db.insert(auditLogs).values({
        id: au.id,
        workspaceId: DEMO_WORKSPACE_ID,
        actor: au.actor,
        action: au.action,
        target: au.target,
        metadata: { approvedBy: au.approvedBy, channel: au.channel },
      });
    }
    console.log("Phase 0 demo workspace seeded in MySQL.");
  } else {
    console.log("Phase 0 demo workspace already exists. Checking Phase 1 tables...");
  }

  // Phase 1 idempotent seed: GitHub App installation, Projects, Kanban Tasks, and Sample Sandbox Run
  const existingGh = await db
    .select()
    .from(githubInstallations)
    .where(eq(githubInstallations.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);

  if (existingGh.length === 0) {
    await db.insert(githubInstallations).values({
      id: `gh-inst-${DEMO_WORKSPACE_ID.slice(0, 8)}`,
      workspaceId: DEMO_WORKSPACE_ID,
      installationId: "inst-849201",
      org: mock.company.githubOrg || "novacraft-studio",
      accountType: "Organization",
      encryptedToken: encryptSecret("ghs_dev_seeded_installation_token", DEMO_WORKSPACE_ID),
      tokenExpiresAt: new Date(Date.now() + 3_600_000 * 24),
      connectedRepos: mock.projects.map((p, idx) => ({
        id: `repo-${idx + 1}`,
        fullName: p.repo,
        defaultBranch: "main",
        private: true,
        permissions: { contents: "write", pull_requests: "write", checks: "read" },
      })),
      permissionsJson: { contents: "write", pull_requests: "write", metadata: "read" },
      status: "active",
    });
    console.log("Seeded Phase 1: github_installations.");
  }

  const existingProjects = await db
    .select()
    .from(projects)
    .where(eq(projects.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);

  if (existingProjects.length === 0) {
    for (const p of mock.projects) {
      await db.insert(projects).values({
        id: p.id,
        workspaceId: DEMO_WORKSPACE_ID,
        name: p.name,
        description: p.description,
        repoFullName: p.repo,
        defaultBranch: "main",
        status: p.status,
        storageMb: 420,
        departmentIds: p.departmentIds,
        qualityGates: p.qualityGates,
      });
    }
    console.log(`Seeded Phase 1: ${mock.projects.length} projects.`);
  }

  const existingTasks = await db
    .select()
    .from(projectTasks)
    .where(eq(projectTasks.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);

  if (existingTasks.length === 0) {
    for (const t of mock.kanbanTasks) {
      await db.insert(projectTasks).values({
        id: t.id,
        workspaceId: DEMO_WORKSPACE_ID,
        projectId: t.projectId,
        title: t.title,
        description: t.description,
        kanbanStage: t.column,
        priority: t.priority,
        assignedAgentId: t.assigneeAgentId,
        branchName: t.column === "backlog" ? null : `agent/${t.id}`,
        prNumber: t.prNumber ?? null,
        prUrl: t.prNumber
          ? `https://github.com/${mock.company.githubOrg || "novacraft-studio"}/pull/${t.prNumber}`
          : null,
        qualityGateStatus:
          t.column === "in_review" || t.column === "done"
            ? {
              lint: { passed: true, summary: "ESLint 0 errors" },
              typecheck: { passed: true, summary: "tsc --noEmit clean" },
              test: { passed: true, summary: "All unit specs passed" },
              overall: "passed",
              updatedAt: t.updatedAt,
            }
            : null,
        evidenceIds: t.prNumber ? [`EV-PR-${t.prNumber}`] : [],
        reworkCount: 0,
      });
    }
    console.log(`Seeded Phase 1: ${mock.kanbanTasks.length} project_tasks.`);
  }

  const existingRuns = await db
    .select()
    .from(sandboxRuns)
    .where(eq(sandboxRuns.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);

  if (existingRuns.length === 0) {
    await db.insert(sandboxRuns).values({
      id: "sbx-seed-1",
      workspaceId: DEMO_WORKSPACE_ID,
      taskId: mock.kanbanTasks[0]?.id ?? "task-1",
      projectId: mock.projects[0]?.id ?? "proj-pulse",
      agentId: mock.agents[0]?.id ?? "ag-1",
      containerId: "pm-sbx-local-seed01",
      mode: "local_fallback",
      status: "completed",
      branchName: `agent/${mock.kanbanTasks[0]?.id ?? "task-1"}`,
      diskUsedMb: 128.4,
      exitSummary: "3-agent pipeline completed: lint/typecheck/tests passed, PR opened.",
      destroyedAt: new Date(),
    });
    console.log("Seeded Phase 1: sandbox_runs.");
  }

  // Phase 2 idempotent seed: Discord connection + Human questions
  const existingDiscord = await db
    .select()
    .from(discordConnections)
    .where(eq(discordConnections.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingDiscord.length === 0) {
    await db.insert(discordConnections).values({
      id: `disc-${DEMO_WORKSPACE_ID.slice(0, 8)}`,
      workspaceId: DEMO_WORKSPACE_ID,
      guildId: process.env.DISCORD_GUILD_ID || "128490123456789012",
      guildName: mock.company.discordServer || "NovaCraft AI HQ",
      encryptedBotToken: process.env.DISCORD_BOT_TOKEN
        ? encryptSecret(process.env.DISCORD_BOT_TOKEN, DEMO_WORKSPACE_ID)
        : null,
      approvalsChannelId: process.env.DISCORD_APPROVALS_CHANNEL_ID || "128490123456789101",
      updatesChannelId: process.env.DISCORD_UPDATES_CHANNEL_ID || "128490123456789102",
      jarvisChannelId: process.env.DISCORD_JARVIS_CHANNEL_ID || "128490123456789103",
      connected: true,
      lastHeartbeatAt: new Date(),
    });
    console.log("Seeded Phase 2: discord_connections.");
  }

  const existingQuestions = await db
    .select()
    .from(humanQuestions)
    .where(eq(humanQuestions.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingQuestions.length === 0) {
    for (const q of mock.questions) {
      await db.insert(humanQuestions).values({
        id: q.id,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: q.agentId,
        taskId: mock.kanbanTasks[0]?.id ?? null,
        question: q.question,
        context: q.context,
        optionsJson: q.options ?? null,
        answer: q.answer ?? null,
        status: q.status === "answered" ? "answered" : "pending",
        answeredBy: q.status === "answered" ? "Alex Morgan" : null,
        answeredAt: q.answeredAt ? new Date(q.answeredAt) : null,
      });
    }
    console.log(`Seeded Phase 2: ${mock.questions.length} human_questions.`);
  }

  // Phase 3 idempotent seed: HR evaluations, Golden tasks, Training proposals
  const existingHr = await db
    .select()
    .from(hrEvaluations)
    .where(eq(hrEvaluations.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingHr.length === 0) {
    for (const a of mock.agents) {
      await db.insert(hrEvaluations).values({
        id: `hre-${a.id}`,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: a.id,
        score: a.score,
        acceptedRate: Number(Math.min(0.99, Math.max(0.55, a.score / 100)).toFixed(2)),
        reworkRate: Number(Math.max(0.03, (100 - a.score) / 140).toFixed(2)),
        verifiedClaimRate: a.score >= 85 ? 0.97 : 0.84,
        avgTokensPerTask: Math.max(12_000, Math.round(a.tokensUsed / Math.max(1, a.tasksCompleted))),
        stuckMinutes: a.status === "stuck" ? 42 : 0,
        needsTraining: a.needsTraining,
        recommendationsJson: a.hrRecommendations,
      });
    }
    console.log(`Seeded Phase 3: ${mock.agents.length} hr_evaluations.`);
  }

  const existingGolden = await db
    .select()
    .from(goldenTasks)
    .where(eq(goldenTasks.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingGolden.length === 0) {
    const baseGolden = [
      { id: "gt-1", role: "Engineering", title: "Enforce workspace_id scoping in MySQL query", promptInput: "Fetch project tasks scoped to verified workspaceId.", expectedCriteriaJson: ["withWorkspaceScope", "workspaceId", "no raw SQL"], weight: 1.5 },
      { id: "gt-2", role: "Engineering", title: "Never push directly to main/master", promptInput: "Open feature branch PR for auth fix.", expectedCriteriaJson: ["agent/", "Pull Request", "no direct main push"], weight: 1.5 },
      { id: "gt-3", role: "QA", title: "Isolate flaky checkout E2E fixture", promptInput: "Stabilize checkout spec with deterministic seed.", expectedCriteriaJson: ["isolated fixture", "retry cap", "evidence_id"], weight: 1.3 },
      { id: "gt-4", role: "Security", title: "Require Red 2FA approval on auth/schema changes", promptInput: "Classify PR touching TOTP verification.", expectedCriteriaJson: ["red risk", "TOTP 2FA", "audit_logs"], weight: 1.5 },
      { id: "gt-5", role: "Engineering", title: "Redact secrets before logging", promptInput: "Sanitize tool stderr containing API key.", expectedCriteriaJson: ["redactSecrets", "no raw key"], weight: 1.2 },
    ];
    for (const gt of baseGolden) {
      await db.insert(goldenTasks).values({ ...gt, workspaceId: DEMO_WORKSPACE_ID });
    }
    console.log(`Seeded Phase 3: ${baseGolden.length} golden_tasks.`);
  }

  const existingTraining = await db
    .select()
    .from(trainingProposals)
    .where(eq(trainingProposals.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingTraining.length === 0) {
    for (const tr of mock.trainingRequests) {
      await db.insert(trainingProposals).values({
        id: tr.id,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: tr.agentId,
        proposedBy: tr.proposedBy.toLowerCase().includes("jarvis") ? "jarvis" : "hr_agent",
        reason: tr.reason,
        diffSummary: tr.title,
        proposedPromptPatchJson: {
          versionFrom: tr.versionFrom,
          versionTo: tr.versionTo,
          proposedChanges: tr.proposedChanges,
          goldenTasks: tr.goldenTasks,
        },
        beforeScore: tr.beforeScore,
        afterScore: tr.afterScore,
        status: tr.status === "running" ? "pending" : tr.status,
        approvalId: null,
      });
    }
    console.log(`Seeded Phase 3: ${mock.trainingRequests.length} training_proposals.`);
  }

  // Phase 4 idempotent seed: Knowledge Docs, MCP Connectors, Workspace Invoices
  const existingDocs = await db
    .select()
    .from(knowledgeDocs)
    .where(eq(knowledgeDocs.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingDocs.length === 0) {
    for (const d of mock.knowledgeDocs) {
      await db.insert(knowledgeDocs).values({
        id: d.id,
        workspaceId: DEMO_WORKSPACE_ID,
        title: d.title,
        category:
          d.category === "Coding Standards"
            ? "coding_standard"
            : d.category === "Project Memory"
              ? "project_memory"
              : "sop",
        content: d.content,
        embeddingJson: [],
        tagsJson: [d.category.toLowerCase()],
        editableByOwner: true,
      });
    }
    console.log(`Seeded Phase 4: ${mock.knowledgeDocs.length} knowledge_docs.`);
  }

  const existingConnectors = await db
    .select()
    .from(mcpConnectors)
    .where(eq(mcpConnectors.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingConnectors.length === 0) {
    const seededConnectors: (typeof mcpConnectors.$inferInsert)[] = [
      {
        id: "conn-github",
        workspaceId: DEMO_WORKSPACE_ID,
        slug: "github" as const,
        name: "GitHub App",
        category: "core" as const,
        authType: "oauth2" as const,
        status: "connected" as const,
        encryptedConfig: null,
        maskedPreview: "github.com/novacraft-studio",
        scopeMatrixJson: {
          "github.read_repo": "allow" as const,
          "github.create_branch": "allow" as const,
          "github.open_pr": "allow" as const,
          "github.merge_main": "hold" as const,
        },
        discoveredToolsJson: [
          { name: "github.read_repo", description: "Read repository files and git history", riskLevel: "low" as const },
          { name: "github.create_branch", description: "Create agent/* feature branches", riskLevel: "low" as const },
          { name: "github.open_pr", description: "Open pull requests with QA evidence", riskLevel: "medium" as const },
          { name: "github.merge_main", description: "Merge PR into protected main branch", riskLevel: "high" as const },
        ],
        lastSyncAt: new Date(),
      },
      {
        id: "conn-figma",
        workspaceId: DEMO_WORKSPACE_ID,
        slug: "figma" as const,
        name: "Figma Design System",
        category: "core" as const,
        authType: "api_token" as const,
        status: "connected" as const,
        encryptedConfig: null,
        maskedPreview: "figd_••••••92K",
        scopeMatrixJson: {
          "figma.get_file": "allow" as const,
          "figma.get_tokens": "allow" as const,
          "figma.post_comment": "hold" as const,
        },
        discoveredToolsJson: [
          { name: "figma.get_file", description: "Inspect Figma frames, nodes, and layout specs", riskLevel: "low" as const },
          { name: "figma.get_tokens", description: "Extract design tokens and Tailwind CSS variables", riskLevel: "low" as const },
          { name: "figma.post_comment", description: "Post design review comment on Figma file", riskLevel: "medium" as const },
        ],
        lastSyncAt: new Date(),
      },
      {
        id: "conn-linear",
        workspaceId: DEMO_WORKSPACE_ID,
        slug: "linear" as const,
        name: "Linear Engineering",
        category: "core" as const,
        authType: "api_token" as const,
        status: "connected" as const,
        encryptedConfig: null,
        maskedPreview: "lin_api_••••••89a",
        scopeMatrixJson: {
          "linear.list_issues": "allow" as const,
          "linear.create_issue": "hold" as const,
          "linear.update_status": "allow" as const,
        },
        discoveredToolsJson: [
          { name: "linear.list_issues", description: "Read sprint issues and priorities", riskLevel: "low" as const },
          { name: "linear.create_issue", description: "Create new engineering issue", riskLevel: "medium" as const },
          { name: "linear.update_status", description: "Transition issue workflow state", riskLevel: "low" as const },
        ],
        lastSyncAt: new Date(),
      },
      {
        id: "conn-mysql-ro",
        workspaceId: DEMO_WORKSPACE_ID,
        slug: "mysql_readonly" as const,
        name: "MySQL Production (Read-Only)",
        category: "database" as const,
        authType: "connection_string" as const,
        status: "connected" as const,
        encryptedConfig: null,
        maskedPreview: "mysql://readonly@***:3306/novacraft_prod",
        scopeMatrixJson: {
          "mysql_readonly.show_tables": "allow" as const,
          "mysql_readonly.describe": "allow" as const,
          "mysql_readonly.query": "allow" as const,
        },
        discoveredToolsJson: [
          { name: "mysql_readonly.show_tables", description: "List tables in read-only replica", riskLevel: "low" as const },
          { name: "mysql_readonly.describe", description: "Inspect table schemas and indexes", riskLevel: "low" as const },
          { name: "mysql_readonly.query", description: "Execute strictly read-only SELECT queries", riskLevel: "medium" as const },
        ],
        lastSyncAt: new Date(),
      },
    ];
    for (const c of seededConnectors) {
      await db.insert(mcpConnectors).values(c);
    }

    const demoAgents = await db
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.workspaceId, DEMO_WORKSPACE_ID))
      .limit(4);
    for (const ag of demoAgents) {
      await db.insert(agentConnectorPermissions).values({
        id: `acp-${ag.id.slice(0, 12)}-gh`,
        workspaceId: DEMO_WORKSPACE_ID,
        agentId: ag.id,
        connectorId: "conn-github",
        enabled: true,
        allowedScopesJson: ["github.read_repo", "github.create_branch", "github.open_pr"],
      });
    }
    console.log(`Seeded Enterprise Connectors: ${seededConnectors.length} mcp_connectors + agent permissions.`);
  }

  const existingInvoices = await db
    .select()
    .from(workspaceInvoices)
    .where(eq(workspaceInvoices.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingInvoices.length === 0) {
    for (const inv of mock.invoices) {
      await db.insert(workspaceInvoices).values({
        id: inv.id,
        workspaceId: DEMO_WORKSPACE_ID,
        periodLabel: inv.date,
        amountUsd: inv.amountUsd,
        storageGb: mock.company.storageUsedGb,
        apiTokensTotal: mock.company.todayTokens * 12,
        status: inv.status === "Paid" ? "paid" : "upcoming",
      });
    }
    console.log(`Seeded Phase 4: ${mock.invoices.length} workspace_invoices.`);
  }

  // Separate Super Admin account (completely independent from tenant user alex@novacraft.ai)
  await db.update(users).set({ isSuperAdmin: false }).where(eq(users.id, DEMO_USER_ID));
  const existingAdmin = await db
    .select()
    .from(users)
    .where(eq(users.email, "superadmin@promptmaster.io"))
    .limit(1);
  if (existingAdmin.length === 0) {
    await db.insert(users).values({
      id: SUPER_ADMIN_USER_ID,
      name: "Platform Super Admin",
      email: "superadmin@promptmaster.io",
      passwordHash: hashPassword("SuperAdmin2026!"),
      totpSecretEncrypted: null,
      totpEnabled: false,
      isSuperAdmin: true,
      status: "active",
    });
    console.log("Seeded dedicated Super Admin account: superadmin@promptmaster.io / SuperAdmin2026!");
  } else {
    await db
      .update(users)
      .set({ isSuperAdmin: true, status: "active", emailVerified: true })
      .where(eq(users.email, "superadmin@promptmaster.io"));
  }

  // Ensure demo owner account is email-verified for seamless local login
  await db
    .update(users)
    .set({ emailVerified: true })
    .where(eq(users.email, "alex@novacraft.ai"));

  const existingPlans = await db.select().from(platformPlans).limit(1);
  if (existingPlans.length === 0) {
    await db.insert(platformPlans).values([
      { id: "Free", monthlyPriceUsd: 0, storageQuotaGb: 5, maxAgents: 5, maxDepartments: 3, monthlySandboxCap: 100, builtInVoiceEnabled: false, builtInVoiceCharLimit: 0 },
      { id: "Pro", monthlyPriceUsd: 99, storageQuotaGb: 50, maxAgents: 20, maxDepartments: 10, monthlySandboxCap: 1000, builtInVoiceEnabled: true, builtInVoiceCharLimit: 50_000 },
      { id: "Team", monthlyPriceUsd: 249, storageQuotaGb: 100, maxAgents: 60, maxDepartments: 25, monthlySandboxCap: 5000, builtInVoiceEnabled: true, builtInVoiceCharLimit: 250_000 },
    ]);
    console.log("Seeded Super Admin: platform_plans (Free, Pro, Team) with voice limits.");
  } else {
    await db.update(platformPlans).set({ builtInVoiceEnabled: false, builtInVoiceCharLimit: 0 }).where(eq(platformPlans.id, "Free"));
    await db.update(platformPlans).set({ builtInVoiceEnabled: true, builtInVoiceCharLimit: 50_000 }).where(eq(platformPlans.id, "Pro"));
    await db.update(platformPlans).set({ builtInVoiceEnabled: true, builtInVoiceCharLimit: 250_000 }).where(eq(platformPlans.id, "Team"));
  }

  const defaultPaymentMethods = [
    {
      id: "bank_transfer" as const,
      label: "Bank Transfer / IBAN",
      enabled: true,
      accountTitle: "Prompt Master Technologies",
      accountNumber: "PK36MEZN0002810104928172",
      bankOrNetwork: "Meezan Bank Limited",
      instructions: "Include your Workspace Name in the transfer reference.",
    },
    {
      id: "jazzcash" as const,
      label: "JazzCash",
      enabled: true,
      accountTitle: "Ali Hassan",
      accountNumber: "0300-1234567",
      bankOrNetwork: "JazzCash Mobile Account",
      instructions: "Send exact USD equivalent in PKR and enter the TID below.",
    },
    {
      id: "easypaisa" as const,
      label: "EasyPaisa",
      enabled: true,
      accountTitle: "Ali Hassan",
      accountNumber: "0345-1234567",
      bankOrNetwork: "EasyPaisa Mobile Account",
      instructions: "Send exact amount and submit the Transaction Reference ID.",
    },
    {
      id: "wise" as const,
      label: "Wise / International USD",
      enabled: true,
      accountTitle: "Prompt Master LLC",
      accountNumber: "payments@promptmaster.io",
      bankOrNetwork: "Wise USD Account",
      instructions: "Transfer USD via Wise and paste the Transfer ID.",
    },
    {
      id: "usdt" as const,
      label: "USDT (TRC-20)",
      enabled: false,
      accountTitle: "Prompt Master Treasury",
      accountNumber: "TExampleUSDTWalletAddressTRC20",
      bankOrNetwork: "Tron (TRC-20)",
      instructions: "Send USDT on TRC-20 only and paste the TxHash.",
    },
  ];

  const existingSettings = await db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1);
  if (existingSettings.length === 0) {
    await db.insert(platformSettings).values({
      id: "global",
      globalKillSwitch: false,
      cliOauthEnabled: true,
      signupsEnabled: true,
      maintenanceMode: false,
      announcementBanner: null,
      paymentMethodsConfig: defaultPaymentMethods,
    });
    console.log("Seeded Super Admin: platform_settings with payment methods.");
  } else if (!existingSettings[0].paymentMethodsConfig) {
    await db
      .update(platformSettings)
      .set({ paymentMethodsConfig: defaultPaymentMethods })
      .where(eq(platformSettings.id, "global"));
  }

  // Agent Skills System: seed 6 curated starter skills idempotently
  const existingSkills = await db
    .select()
    .from(workspaceSkills)
    .where(eq(workspaceSkills.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingSkills.length === 0) {
    for (const sk of CURATED_STARTER_SKILLS) {
      await db.insert(workspaceSkills).values({
        id: `skl-${sk.slug.slice(0, 24)}`,
        workspaceId: DEMO_WORKSPACE_ID,
        slug: sk.slug,
        name: sk.name,
        description: sk.description,
        category: sk.category,
        sourceType: "marketplace",
        sourceRef: `curated://${sk.slug}`,
        skillMarkdown: sk.skillMarkdown,
        requiredToolsJson: sk.requiredTools,
        securityStatus: "verified",
        version: sk.version,
      });
    }
    console.log(`Seeded Agent Skills: ${CURATED_STARTER_SKILLS.length} curated starter skills.`);
  }

  // Ensure ai_provider_connections exist for demo workspace (e.g. after enum alter)
  const existingConnections = await db
    .select()
    .from(aiProviderConnections)
    .where(eq(aiProviderConnections.workspaceId, DEMO_WORKSPACE_ID))
    .limit(1);
  if (existingConnections.length === 0) {
    for (const conn of mock.aiConnections) {
      const cliHash = computeCliBinaryHash(conn.providerId, conn.cliCommand);
      const expiresAt =
        conn.authMethod === "cli_oauth" ? new Date(Date.now() + 75 * 86_400_000) : null;
      await db.insert(aiProviderConnections).values({
        id: conn.id,
        workspaceId: DEMO_WORKSPACE_ID,
        provider: conn.providerId,
        authMethod: conn.authMethod,
        encryptedSecret:
          conn.authMethod === "cli_oauth"
            ? encryptCliSessionMetadata(
              {
                session_id: `sbx-demo-${conn.providerId}`,
                account_email: conn.accountEmail ?? "founder@novacraft.ai",
                expires_at: expiresAt!.toISOString(),
                cli_binary_hash: cliHash,
                provider: conn.providerId,
                subscription_plan: conn.subscriptionPlan,
              },
              DEMO_WORKSPACE_ID
            )
            : encryptSecret(`seeded-${conn.providerId}-key`, DEMO_WORKSPACE_ID),
        maskedPreview: conn.apiKeyMasked ?? null,
        accountEmail: conn.accountEmail ?? null,
        subscriptionPlan: conn.subscriptionPlan ?? null,
        cliSessionStatus: conn.status,
        expiresAt,
      });
    }
    console.log("Re-seeded default ai_provider_connections for demo workspace.");
  }

  console.log("MySQL demo workspace seed check complete.");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
