-- Jarvis long-term memory: facts, preferences and decisions each user's Jarvis keeps across sessions.
CREATE TABLE IF NOT EXISTS jarvis_memories (
  id varchar(36) NOT NULL PRIMARY KEY,
  workspace_id varchar(36) NOT NULL,
  user_id varchar(36) NOT NULL,
  content varchar(500) NOT NULL,
  source enum('jarvis','user') NOT NULL DEFAULT 'jarvis',
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY jmem_workspace_user_idx (workspace_id, user_id, created_at),
  CONSTRAINT jmem_ws_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
