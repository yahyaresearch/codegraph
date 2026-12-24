-- Phase 4: Local Git insights, batch scans, and report storage.
-- Commit subjects only; never store full diffs or file contents.

CREATE TABLE IF NOT EXISTS git_repos (
  scan_id TEXT PRIMARY KEY,
  head_sha TEXT NOT NULL DEFAULT '',
  default_branch TEXT NOT NULL DEFAULT '',
  primary_timezone TEXT NOT NULL DEFAULT '+0000',
  is_shallow INTEGER NOT NULL DEFAULT 0,
  commit_count INTEGER NOT NULL DEFAULT 0,
  author_count INTEGER NOT NULL DEFAULT 0,
  branch_count INTEGER NOT NULL DEFAULT 0,
  tag_count INTEGER NOT NULL DEFAULT 0,
  first_commit_at TEXT,
  last_commit_at TEXT,
  momentum TEXT NOT NULL DEFAULT 'unknown',
  momentum_reason TEXT NOT NULL DEFAULT '',
  bus_factor INTEGER NOT NULL DEFAULT 0,
  health_checks_json TEXT NOT NULL DEFAULT '[]',
  summary_json TEXT NOT NULL DEFAULT '{}',
  collected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS git_authors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL,
  author_key TEXT NOT NULL,
  name TEXT NOT NULL,
  emails_json TEXT NOT NULL DEFAULT '[]',
  commits INTEGER NOT NULL DEFAULT 0,
  additions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  files_touched INTEGER NOT NULL DEFAULT 0,
  first_commit_at TEXT,
  last_commit_at TEXT,
  is_bot INTEGER NOT NULL DEFAULT 0,
  active_days INTEGER NOT NULL DEFAULT 0,
  share_pct REAL NOT NULL DEFAULT 0,
  streak_days INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_git_authors_scan ON git_authors(scan_id, commits DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_git_authors_unique ON git_authors(scan_id, author_key);

CREATE TABLE IF NOT EXISTS git_commits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL,
  sha TEXT NOT NULL,
  author_key TEXT NOT NULL,
  committed_at TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  additions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  files_changed INTEGER NOT NULL DEFAULT 0,
  is_merge INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_git_commits_scan_date ON git_commits(scan_id, committed_at DESC);
CREATE INDEX IF NOT EXISTS idx_git_commits_author ON git_commits(scan_id, author_key, committed_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_git_commits_unique ON git_commits(scan_id, sha);

CREATE TABLE IF NOT EXISTS git_file_stats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL,
  path TEXT NOT NULL,
  commits INTEGER NOT NULL DEFAULT 0,
  authors INTEGER NOT NULL DEFAULT 0,
  top_author_key TEXT NOT NULL DEFAULT '',
  top_author_share REAL NOT NULL DEFAULT 0,
  last_changed_at TEXT,
  churn INTEGER NOT NULL DEFAULT 0,
  additions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_git_file_stats_scan ON git_file_stats(scan_id, commits DESC);
CREATE INDEX IF NOT EXISTS idx_git_file_stats_owner ON git_file_stats(scan_id, top_author_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_git_file_stats_unique ON git_file_stats(scan_id, path);

CREATE TABLE IF NOT EXISTS git_branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sha TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  ahead INTEGER NOT NULL DEFAULT 0,
  behind INTEGER NOT NULL DEFAULT 0,
  last_commit_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_git_branches_scan ON git_branches(scan_id, is_default DESC, last_commit_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_git_branches_unique ON git_branches(scan_id, name);

CREATE TABLE IF NOT EXISTS git_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sha TEXT NOT NULL,
  tagged_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_git_tags_scan ON git_tags(scan_id, tagged_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_git_tags_unique ON git_tags(scan_id, name);

CREATE TABLE IF NOT EXISTS git_daily (
  scan_id TEXT NOT NULL,
  day TEXT NOT NULL,
  commits INTEGER NOT NULL DEFAULT 0,
  additions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scan_id, day)
);

CREATE INDEX IF NOT EXISTS idx_git_daily_scan ON git_daily(scan_id, day ASC);

CREATE TABLE IF NOT EXISTS git_hours (
  scan_id TEXT NOT NULL,
  tz_mode TEXT NOT NULL DEFAULT 'utc',
  weekday INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  commits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scan_id, tz_mode, weekday, hour)
);

CREATE INDEX IF NOT EXISTS idx_git_hours_scan ON git_hours(scan_id, tz_mode);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  job_id TEXT,
  depth TEXT NOT NULL DEFAULT '100',
  created_by TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  summary_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_batches_created ON batches(created_at DESC);

CREATE TABLE IF NOT EXISTS batch_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  url TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  scan_id TEXT,
  job_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  percent INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_batch_items_batch ON batch_items(batch_id, id ASC);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  scan_id TEXT NOT NULL,
  batch_id TEXT,
  kind TEXT NOT NULL,
  format TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  options_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT,
  created_at TEXT NOT NULL,
  path TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_scan ON reports(scan_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at DESC);

CREATE TABLE IF NOT EXISTS report_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO report_settings (key, value, updated_at) VALUES
  ('organization_name', '', datetime('now')),
  ('git_timeout_seconds', '60', datetime('now')),
  ('max_history_commits', '5000', datetime('now')),
  ('bus_factor_threshold_pct', '80', datetime('now')),
  ('bus_factor_min_commits', '5', datetime('now')),
  ('report_retention_days', '30', datetime('now')),
  ('mask_secrets_default', '1', datetime('now'));

