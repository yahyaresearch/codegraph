-- Migration 009: Repo intake sources, scans, classified files, comments,
-- masked secrets (never full plaintext), and static risk findings.

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('git', 'zip', 'folder', 'paste')),
  origin TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sources_kind ON sources(kind);
CREATE INDEX IF NOT EXISTS idx_sources_created ON sources(created_at DESC);

CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  project_id TEXT,
  job_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  started_at TEXT,
  finished_at TEXT,
  files_total INTEGER NOT NULL DEFAULT 0,
  files_scanned INTEGER NOT NULL DEFAULT 0,
  bytes_total INTEGER NOT NULL DEFAULT 0,
  total_lines INTEGER NOT NULL DEFAULT 0,
  comment_lines INTEGER NOT NULL DEFAULT 0,
  languages_json TEXT NOT NULL DEFAULT '{}',
  summary_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_scans_status ON scans(status);
CREATE INDEX IF NOT EXISTS idx_scans_source ON scans(source_id);
CREATE INDEX IF NOT EXISTS idx_scans_created ON scans(created_at DESC);

CREATE TABLE IF NOT EXISTS scan_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  language TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('source', 'test', 'config', 'docs', 'vendor', 'generated', 'binary')),
  size INTEGER NOT NULL DEFAULT 0,
  lines INTEGER NOT NULL DEFAULT 0,
  blank_lines INTEGER NOT NULL DEFAULT 0,
  comment_lines INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  mtime_ms INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_scan_files_scan ON scan_files(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_files_lang ON scan_files(scan_id, language);
CREATE INDEX IF NOT EXISTS idx_scan_files_kind ON scan_files(scan_id, kind);

CREATE TABLE IF NOT EXISTS scan_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT '',
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('line', 'block', 'doc', 'license', 'commented_code')),
  tag TEXT NOT NULL CHECK (tag IN ('TODO', 'FIXME', 'HACK', 'XXX', 'BUG', 'NOTE', 'OPTIMIZE', 'DEPRECATED', 'none')),
  priority TEXT NOT NULL DEFAULT 'low' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  text TEXT NOT NULL,
  author_hint TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_scan_comments_scan ON scan_comments(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_comments_tag ON scan_comments(scan_id, tag);
CREATE INDEX IF NOT EXISTS idx_scan_comments_kind ON scan_comments(scan_id, kind);
CREATE INDEX IF NOT EXISTS idx_scan_comments_file ON scan_comments(scan_id, file_path);

CREATE TABLE IF NOT EXISTS scan_secrets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  line INTEGER NOT NULL,
  rule_id TEXT NOT NULL,
  rule_name TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  masked_value TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  entropy REAL NOT NULL DEFAULT 0,
  remediation TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ignored', 'resolved')),
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_scan_secrets_scan ON scan_secrets(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_secrets_severity ON scan_secrets(scan_id, severity);
CREATE INDEX IF NOT EXISTS idx_scan_secrets_status ON scan_secrets(scan_id, status);
CREATE INDEX IF NOT EXISTS idx_scan_secrets_fp ON scan_secrets(fingerprint);

CREATE TABLE IF NOT EXISTS scan_risks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  line INTEGER NOT NULL,
  language TEXT NOT NULL DEFAULT '',
  rule_id TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  fix_hint TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_scan_risks_scan ON scan_risks(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_risks_severity ON scan_risks(scan_id, severity);
CREATE INDEX IF NOT EXISTS idx_scan_risks_category ON scan_risks(scan_id, category);

CREATE TABLE IF NOT EXISTS secret_allowlist (
  fingerprint TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  added_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS intake_settings (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  max_clone_mb INTEGER NOT NULL DEFAULT 250,
  max_upload_mb INTEGER NOT NULL DEFAULT 100,
  max_files INTEGER NOT NULL DEFAULT 15000,
  max_file_bytes INTEGER NOT NULL DEFAULT 2097152,
  retention_count INTEGER NOT NULL DEFAULT 25,
  allowed_roots_json TEXT NOT NULL DEFAULT '[]',
  git_path_override TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO intake_settings (id) VALUES ('default');

