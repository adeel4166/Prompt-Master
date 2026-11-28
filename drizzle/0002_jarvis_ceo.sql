-- Jarvis CEO: persistent per-user chat, attachments, directives, agent meetings, agent messages.
CREATE TABLE IF NOT EXISTS jarvis_messages (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  user_id varchar(36) NOT NULL,
  role enum('user','assistant') NOT NULL,
  content longtext NOT NULL,
  attachments_json json NOT NULL,
  actions_json json NOT NULL,
  telemetry_json json NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY jm_workspace_user_idx (workspace_id, user_id, created_at),
  CONSTRAINT jm_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS jarvis_attachments (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  user_id varchar(36) NOT NULL,
  file_name varchar(255) NOT NULL,
  mime_type varchar(120) NOT NULL,
  kind enum('image','pdf','text','document') NOT NULL,
  size_bytes int NOT NULL,
  storage_path varchar(512) NOT NULL,
  extracted_text longtext NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ja_workspace_user_idx (workspace_id, user_id),
  CONSTRAINT ja_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ceo_directives (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  scope enum('company','department','agent') NOT NULL,
  target_id varchar(36) NULL,
  text text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_by varchar(160) NOT NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY cd_workspace_idx (workspace_id, active),
  CONSTRAINT cd_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS agent_meetings (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  title varchar(200) NOT NULL,
  agenda text NOT NULL,
  participant_ids json NOT NULL,
  status enum('scheduled','running','completed','failed','cancelled') NOT NULL DEFAULT 'scheduled',
  scheduled_for timestamp NULL,
  transcript_json json NOT NULL,
  minutes longtext NULL,
  action_items_json json NOT NULL,
  created_by varchar(160) NOT NULL,
  created_by_user_id varchar(36) NULL,
  error text NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at timestamp NULL,
  KEY am_workspace_idx (workspace_id, status),
  CONSTRAINT am_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS agent_messages (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  thread_id varchar(36) NOT NULL,
  from_kind enum('user','jarvis','agent') NOT NULL,
  from_id varchar(36) NULL,
  from_name varchar(160) NOT NULL,
  to_agent_id varchar(36) NULL,
  to_name varchar(160) NULL,
  content longtext NOT NULL,
  meeting_id varchar(36) NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY amsg_workspace_idx (workspace_id, created_at),
  KEY amsg_thread_idx (workspace_id, thread_id),
  CONSTRAINT amsg_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
