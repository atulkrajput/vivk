-- Admin-only personal area: owner flag, model router log, notes, MCP token version.
-- Run it against the app's database, e.g.  mysql -u USER -p DB_NAME < sql/005_admin_area.sql
-- Then link your account once:             node scripts/set-admin-user.js you@example.com

-- One row per request made through the admin model router (admin chat and MCP ask_vivk)
CREATE TABLE IF NOT EXISTS ai_request_logs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  source ENUM('admin_chat', 'mcp') NOT NULL,
  conversation_id CHAR(36) NULL,
  provider VARCHAR(20) NOT NULL,
  model VARCHAR(100) NOT NULL,
  task_type VARCHAR(20) NOT NULL,
  route_reason VARCHAR(20) NOT NULL COMMENT 'manual, task, length or default',
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  tokens_estimated TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 when the provider sent no final count',
  cost_usd DECIMAL(12, 8) NOT NULL DEFAULT 0 COMMENT 'At the prices in force when the request ran',
  latency_ms INT NOT NULL DEFAULT 0,
  status ENUM('success', 'error', 'refused', 'aborted') NOT NULL,
  error_message VARCHAR(255) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ai_request_logs_user_created (user_id, created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS admin_notes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  source ENUM('admin', 'mcp') NOT NULL DEFAULT 'admin',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_admin_notes_user_created (user_id, created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- The MCP token itself is never stored: it is derived from MCP_TOKEN_SECRET and this version.
-- Raising the version revokes the previous token.
CREATE TABLE IF NOT EXISTS mcp_token_state (
  user_id CHAR(36) NOT NULL PRIMARY KEY,
  version INT NOT NULL DEFAULT 1,
  rotated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 1 for the single admin account, NULL for everyone else. The unique key allows any number of
-- NULLs but only one 1, so a second admin account is impossible.
ALTER TABLE users
  ADD COLUMN is_admin TINYINT(1) NULL DEFAULT NULL,
  ADD UNIQUE KEY uq_users_is_admin (is_admin);
