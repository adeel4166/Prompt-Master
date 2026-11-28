import assert from "node:assert/strict";
import {
  computeCliBinaryHash,
  decryptCliSessionMetadata,
  decryptSecret,
  encryptCliSessionMetadata,
  encryptSecret,
  maskApiKey,
} from "../src/lib/server/crypto";
import { generateTotpSetup, getCurrentTotpCode, verifyTotpToken } from "../src/lib/server/auth";
import { withWorkspaceScope } from "../src/lib/server/tenant-db";
import { evaluateToolCall, redactSecrets } from "../src/lib/server/policy-engine";

async function main() {
  const WS_A = "11111111-1111-4111-8111-111111111111";
  const WS_B = "99999999-9999-4999-8999-999999999999";

  // 1. AES-256-GCM API Key Encryption + Cross-Tenant AAD Rejection
  const rawKey = "sk-ant-api03-super-secret-live-key-9f2a";
  const encKey = encryptSecret(rawKey, WS_A);
  assert.notEqual(encKey, rawKey);
  assert.equal(decryptSecret(encKey, WS_A), rawKey);
  assert.throws(() => decryptSecret(encKey, WS_B), "Cross-tenant decryption must fail");
  assert.equal(maskApiKey(rawKey, "anthropic"), "sk-ant-...9f2a");

  // 2. Encrypted CLI Session Metadata Isolation
  const cliHash = computeCliBinaryHash("anthropic", "claude");
  const encCli = encryptCliSessionMetadata(
    {
      session_id: "sbx-1111-anthropic",
      account_email: "founder@novacraft.ai",
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      cli_binary_hash: cliHash,
      provider: "anthropic",
    },
    WS_A
  );
  assert.equal(decryptCliSessionMetadata(encCli, WS_A).cli_binary_hash, cliHash);
  assert.throws(() => decryptCliSessionMetadata(encCli, WS_B), "Cross-tenant CLI session decryption must fail");

  // 3. TOTP 2FA Verification (otpauth RFC 6238)
  const { base32 } = generateTotpSetup("founder@novacraft.ai");
  const liveCode = getCurrentTotpCode(base32);
  assert.equal(verifyTotpToken(liveCode, base32), true);
  assert.equal(verifyTotpToken("000000", base32), false);

  // 4. withWorkspaceScope Strict Tenant Isolation & Append-Only Audit Logs
  const tenantA = withWorkspaceScope(WS_A);
  assert.equal("update" in tenantA.auditLogs, false, "auditLogs must NOT expose update");
  assert.equal("delete" in tenantA.auditLogs, false, "auditLogs must NOT expose delete");

  // 5. Deterministic Policy Engine: allow / hold / deny + 3-denials-in-1-hour auto-pause
  const agents = await tenantA.agents.list();
  const testAgent = agents[0]!;

  const allowRes = await evaluateToolCall(WS_A, testAgent.id, "read_file", {}, 1000);
  assert.equal(allowRes.decision, "allow");

  const holdRes = await evaluateToolCall(WS_A, testAgent.id, "git_merge_main", {}, 1000);
  assert.equal(holdRes.decision, "hold");
  assert.equal(holdRes.reasonCode, "HOLD_APPROVAL_REQUIRED");

  const d1 = await evaluateToolCall(WS_A, testAgent.id, "rm_rf_root", {}, 500);
  assert.equal(d1.decision, "deny");
  assert.equal(d1.autoPausedAgent, false);

  const d2 = await evaluateToolCall(WS_A, testAgent.id, "exfiltrate_secrets", {}, 500);
  assert.equal(d2.decision, "deny");
  assert.equal(d2.autoPausedAgent, false);

  const d3 = await evaluateToolCall(WS_A, testAgent.id, "deploy_prod_unapproved", {}, 500);
  assert.equal(d3.decision, "deny");
  assert.equal(d3.autoPausedAgent, true, "3rd denial within 1h must auto-pause agent");

  const updatedAgent = await tenantA.agents.getById(testAgent.id);
  assert.equal(updatedAgent?.status, "stopped", "Agent status must be set to stopped after 3 denials");

  // 6. Secret Redaction
  assert.equal(redactSecrets("key sk-ant-api03-1234567890abcdef").includes("sk-ant-"), false);

  console.log("Phase 0 MySQL Backend & Security verification passed (all assertions green).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
