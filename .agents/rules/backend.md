# Backend & Security Rules (Phase 0 — MySQL 8+ Stack)

- **Database & ORM**: **MySQL 8+** (`mysql2` driver + Drizzle ORM `drizzle-orm/mysql-core` & `drizzle-orm/mysql2`), Next.js App Router Route Handlers (`/api/*`) + Server Actions, custom HTTP-only session auth with RFC 6238 TOTP 2FA (`otpauth`), Redis (BullMQ ready), and Unified AI Execution Gateway.
- **Multi-tenancy & Strict Tenant Scoping**:
  - Every tenant-owned MySQL table MUST include a non-null `workspace_id` column (`varchar(36)`) indexed for tenant queries.
  - Because MySQL 8 does not provide native Row-Level Security (RLS), all database access MUST go through `src/lib/server/tenant-db.ts` (`withWorkspaceScope(workspaceId)`), which automatically injects `eq(table.workspaceId, workspaceId)` on every `SELECT`, `UPDATE`, and `DELETE`, and forces `workspaceId` on every `INSERT`.
  - **NEVER** trust a client-provided `workspace_id` (header, query param, or request body). Always extract `workspace_id` from the verified server-side session cookie.
- **Dual Credential Security**:
  - **API Keys (`api_key`)**: Encrypt server-side with `AES-256-GCM` (`src/lib/server/crypto.ts`) bound to `workspace_id` via AAD before storing in `ai_provider_connections.encrypted_secret`. Return only `masked_preview` (e.g., `sk-ant-...9f2a`). Never log or expose raw keys in prompts or responses.
  - **CLI Sessions (`cli_oauth`)**: Store encrypted sandbox session metadata (`session_id`, `account_email`, `expires_at`, `cli_binary_hash`) per workspace in `ai_provider_connections`. Never share or route one workspace's CLI session to another tenant.
- **Deterministic Policy Engine**:
  - `evaluateToolCall(workspaceId, agentId, toolName, args, estimatedTokens)` MUST be 100% pure TypeScript + deterministic DB state checks — **NEVER** invoke an LLM inside firewall or policy evaluation.
  - Auto-pause rule: 3 policy denials for the same agent within 1 hour automatically sets `agents.status = 'stopped'` and inserts an alert + immutable audit log entry.
- **Immutable Audit Log**:
  - `audit_logs` is strictly **append-only**. `withWorkspaceScope(workspaceId)` exposes ONLY `insert` and `select` for `audit_logs` (no `update` or `delete` helpers, and no `PUT`/`PATCH`/`DELETE` API endpoints). MySQL triggers (`BEFORE UPDATE`, `BEFORE DELETE`) enforce immutability at the database layer as well.
- **UI Preservation**:
  - Preserve all existing UI components, visual design, and routes; wire `/lib/store.ts` and interactive auth/onboarding/settings/usage/jarvis views cleanly to the MySQL-backed `/api/*` endpoints.
  - Always use `PRODUCT_NAME` / `PRODUCT_SHORT_NAME` from `src/lib/config.ts` (never hardcode brand names).
