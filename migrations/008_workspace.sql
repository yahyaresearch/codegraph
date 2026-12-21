-- Migration 008: Workspace branding, default ignore patterns, saved views, and backup log.

CREATE TABLE IF NOT EXISTS workspace_profile (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  workspace_name TEXT NOT NULL,
  logo_data_url TEXT NOT NULL DEFAULT '',
  logo_mime TEXT NOT NULL DEFAULT '',
  large_file_lines INTEGER NOT NULL DEFAULT 500,
  complexity_limit INTEGER NOT NULL DEFAULT 15,
  duplicate_block_size INTEGER NOT NULL DEFAULT 6,
  session_idle_minutes INTEGER NOT NULL DEFAULT 60,
  default_theme TEXT NOT NULL DEFAULT 'light' CHECK (default_theme IN ('light', 'dark')),
  default_density TEXT NOT NULL DEFAULT 'comfortable' CHECK (default_density IN ('comfortable', 'compact')),
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ignore_rules (
  id TEXT PRIMARY KEY,
  pattern TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'directory',
  reason TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  screen TEXT NOT NULL,
  name TEXT NOT NULL,
  state_json TEXT NOT NULL,
  is_shared INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views(user_id, screen);

CREATE TABLE IF NOT EXISTS backup_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('BACKUP', 'RESTORE', 'AUTO_BACKUP')),
  filename TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  encrypted INTEGER NOT NULL DEFAULT 0,
  integrity_status TEXT NOT NULL DEFAULT 'ok',
  actor_user_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_backup_log_time ON backup_log(created_at DESC);

INSERT OR IGNORE INTO ignore_rules (id, pattern, category, reason, enabled, is_default) VALUES
  ('ign_node_modules', 'node_modules', 'directory', 'Third-party npm dependencies', 1, 1),
  ('ign_git', '.git', 'directory', 'Git repository metadata', 1, 1),
  ('ign_dist', 'dist', 'directory', 'Compiled build output', 1, 1),
  ('ign_build', 'build', 'directory', 'Build artifacts directory', 1, 1),
  ('ign_next', '.next', 'directory', 'Next.js framework cache', 1, 1),
  ('ign_coverage', 'coverage', 'directory', 'Test coverage reports', 1, 1);

