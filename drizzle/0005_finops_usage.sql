-- FinOps Control Center + live model discovery (applied with `drizzle-kit push --force` on 2026-11-28).
ALTER TABLE `ai_provider_connections` ADD `discovered_models_json` json;
ALTER TABLE `ai_provider_connections` ADD `models_synced_at` timestamp;
ALTER TABLE `ai_provider_connections` ADD `quota_snapshot_json` json;
ALTER TABLE `ai_provider_connections` ADD `last_synced_at` timestamp;
ALTER TABLE `usage_logs` ADD `project_id` varchar(36);
ALTER TABLE `usage_logs` ADD `task_id` varchar(36);
ALTER TABLE `usage_logs` ADD `status` enum('ok','failed') DEFAULT 'ok' NOT NULL;
ALTER TABLE `usage_logs` ADD `error_code` varchar(48);
ALTER TABLE `usage_logs` ADD `routed_from` varchar(64);
ALTER TABLE `workspaces` ADD `routing_rules_json` json;
ALTER TABLE `workspaces` ADD `jarvis_model` varchar(64);
