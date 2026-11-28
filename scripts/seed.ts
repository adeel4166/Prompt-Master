/**
 * Production bootstrap seed (idempotent).
 *
 * Seeds ONLY platform-level configuration that the app needs to run:
 *   - platform_plans (Free / Pro / Team quotas)
 *   - platform_settings ("global" row). Payment methods start DISABLED and EMPTY;
 *     the Super Admin fills in real receiving accounts in /admin/billing.
 *
 * It never creates demo workspaces, demo users, fake credentials or sample data.
 *
 * Optional: promote an existing, signed-up user to Platform Super Admin:
 *   SUPER_ADMIN_EMAIL=you@example.com npm run db:seed
 */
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
import { platformPlans, platformSettings, users } from "../src/lib/server/schema";

async function seed() {
  if (!isMysqlConfigured()) {
    console.error('DATABASE_URL must be set to a valid "mysql://..." URL before running db:seed.');
    process.exit(1);
  }
  const db = getMysqlDb()!;

  const existingPlans = await db.select().from(platformPlans).limit(1);
  if (existingPlans.length === 0) {
    await db.insert(platformPlans).values([
      { id: "Free", monthlyPriceUsd: 0, storageQuotaGb: 5, maxAgents: 5, maxDepartments: 3, monthlySandboxCap: 100, builtInVoiceEnabled: false, builtInVoiceCharLimit: 0 },
      { id: "Pro", monthlyPriceUsd: 99, storageQuotaGb: 50, maxAgents: 20, maxDepartments: 10, monthlySandboxCap: 1000, builtInVoiceEnabled: true, builtInVoiceCharLimit: 50_000 },
      { id: "Team", monthlyPriceUsd: 249, storageQuotaGb: 100, maxAgents: 60, maxDepartments: 25, monthlySandboxCap: 5000, builtInVoiceEnabled: true, builtInVoiceCharLimit: 250_000 },
    ]);
    console.log("Seeded platform_plans (Free, Pro, Team).");
  } else {
    console.log("platform_plans already present — left unchanged (edit them in /admin).");
  }

  const emptyPaymentMethods = (
    [
      ["bank_transfer", "Bank Transfer / IBAN"],
      ["jazzcash", "JazzCash"],
      ["easypaisa", "EasyPaisa"],
      ["wise", "Wise / International USD"],
      ["usdt", "USDT (TRC-20)"],
    ] as const
  ).map(([id, label]) => ({
    id,
    label,
    enabled: false,
    accountTitle: "",
    accountNumber: "",
    bankOrNetwork: "",
    instructions: "",
  }));

  const existingSettings = await db.select().from(platformSettings).where(eq(platformSettings.id, "global")).limit(1);
  if (existingSettings.length === 0) {
    await db.insert(platformSettings).values({
      id: "global",
      globalKillSwitch: false,
      cliOauthEnabled: true,
      signupsEnabled: true,
      maintenanceMode: false,
      announcementBanner: null,
      paymentMethodsConfig: emptyPaymentMethods,
    });
    console.log("Seeded platform_settings (payment methods disabled until configured in /admin/billing).");
  } else {
    console.log("platform_settings already present — left unchanged.");
  }

  const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, adminEmail)).limit(1);
    if (!rows[0]) {
      console.error("SUPER_ADMIN_EMAIL: no user with that email. Sign up first, then re-run the seed.");
      process.exit(1);
    }
    await db.update(users).set({ isSuperAdmin: true, status: "active" }).where(eq(users.id, rows[0].id));
    console.log(`Promoted ${adminEmail} to Platform Super Admin.`);
  }

  console.log("Production bootstrap seed complete.");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
