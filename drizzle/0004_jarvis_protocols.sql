-- Executive Protocols: each user's own one-click Jarvis commands (editable, reorderable, pinnable).
CREATE TABLE IF NOT EXISTS jarvis_protocols (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  user_id varchar(36) NOT NULL,
  label varchar(60) NOT NULL,
  command varchar(1000) NOT NULL,
  icon varchar(24) NOT NULL DEFAULT 'zap',
  pinned boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY jproto_workspace_user_idx (workspace_id, user_id, sort_order),
  CONSTRAINT jproto_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
