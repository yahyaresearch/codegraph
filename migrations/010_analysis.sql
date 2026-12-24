-- Migration 010: Deep static analysis tables for modules, dependency edges,
-- Tarjan cycles, conservative dead code, duplicate clusters, manifest dependencies,
-- health scores, ranked action plans, and scan-to-scan comparisons.

CREATE TABLE IF NOT EXISTS scan_modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT '',
  loc INTEGER NOT NULL DEFAULT 0,
  complexity INTEGER NOT NULL DEFAULT 1,
  cognitive_complexity INTEGER NOT NULL DEFAULT 0,
  max_nesting INTEGER NOT NULL DEFAULT 0,
  function_count INTEGER NOT NULL DEFAULT 0,
  maintainability REAL NOT NULL DEFAULT 100,
  halstead_volume REAL NOT NULL DEFAULT 0,
  fan_in INTEGER NOT NULL DEFAULT 0,
  fan_out INTEGER NOT NULL DEFAULT 0,
  instability REAL NOT NULL DEFAULT 0,
  layer_depth INTEGER NOT NULL DEFAULT 0,
  in_cycle INTEGER NOT NULL DEFAULT 0,
  is_entry INTEGER NOT NULL DEFAULT 0,
  is_test INTEGER NOT NULL DEFAULT 0,
  hotspot_score REAL NOT NULL DEFAULT 0,
  churn_commits INTEGER NOT NULL DEFAULT 0,
  UNIQUE(scan_id, path)
);

CREATE INDEX IF NOT EXISTS idx_scan_modules_scan ON scan_modules(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_modules_cycle ON scan_modules(scan_id, in_cycle);
CREATE INDEX IF NOT EXISTS idx_scan_modules_hotspot ON scan_modules(scan_id, hotspot_score DESC);
CREATE INDEX IF NOT EXISTS idx_scan_modules_lang ON scan_modules(scan_id, language);

CREATE TABLE IF NOT EXISTS scan_edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  from_path TEXT NOT NULL,
  to_path TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('import', 'require', 'include', 'dynamic', 'type_only')),
  resolved INTEGER NOT NULL DEFAULT 1,
  weight INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_scan_edges_scan ON scan_edges(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_edges_from ON scan_edges(scan_id, from_path);
CREATE INDEX IF NOT EXISTS idx_scan_edges_to ON scan_edges(scan_id, to_path);

CREATE TABLE IF NOT EXISTS scan_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL,
  size INTEGER NOT NULL,
  paths_json TEXT NOT NULL,
  suggested_break_json TEXT NOT NULL DEFAULT '{}',
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low'))
);

CREATE INDEX IF NOT EXISTS idx_scan_cycles_scan ON scan_cycles(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_cycles_sev ON scan_cycles(scan_id, severity);

CREATE TABLE IF NOT EXISTS scan_dead_code (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  symbol TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('file', 'export', 'function', 'class', 'unreachable')),
  line INTEGER NOT NULL DEFAULT 1,
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  reason TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scan_dead_code_scan ON scan_dead_code(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_dead_code_kind ON scan_dead_code(scan_id, kind);
CREATE INDEX IF NOT EXISTS idx_scan_dead_code_conf ON scan_dead_code(scan_id, confidence);

CREATE TABLE IF NOT EXISTS scan_duplicates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL,
  path TEXT NOT NULL,
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  similarity REAL NOT NULL DEFAULT 100
);

CREATE INDEX IF NOT EXISTS idx_scan_duplicates_scan ON scan_duplicates(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_duplicates_group ON scan_duplicates(scan_id, group_id);

CREATE TABLE IF NOT EXISTS scan_dependencies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  manifest TEXT NOT NULL,
  ecosystem TEXT NOT NULL,
  name TEXT NOT NULL,
  version_spec TEXT NOT NULL DEFAULT '',
  dev INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  pin_kind TEXT NOT NULL DEFAULT 'range' CHECK (pin_kind IN ('pinned', 'range', 'wildcard', 'git', 'url', 'local')),
  license_hint TEXT NOT NULL DEFAULT '',
  flags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_scan_deps_scan ON scan_dependencies(scan_id);
CREATE INDEX IF NOT EXISTS idx_scan_deps_eco ON scan_dependencies(scan_id, ecosystem);
CREATE INDEX IF NOT EXISTS idx_scan_deps_kind ON scan_dependencies(scan_id, pin_kind);

CREATE TABLE IF NOT EXISTS scan_health (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('project', 'file')),
  path TEXT NOT NULL DEFAULT '',
  score REAL NOT NULL DEFAULT 100,
  grade TEXT NOT NULL CHECK (grade IN ('A', 'B', 'C', 'D', 'F')),
  factors_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_scan_health_scan ON scan_health(scan_id, scope);
CREATE INDEX IF NOT EXISTS idx_scan_health_grade ON scan_health(scan_id, grade);

CREATE TABLE IF NOT EXISTS scan_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL,
  kind TEXT NOT NULL,
  bucket TEXT NOT NULL DEFAULT 'quick_win' CHECK (bucket IN ('quick_win', 'big_win', 'backlog')),
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  effort TEXT NOT NULL CHECK (effort IN ('S', 'M', 'L')),
  impact INTEGER NOT NULL CHECK (impact >= 1 AND impact <= 5),
  score REAL NOT NULL DEFAULT 0,
  targets_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'skipped')),
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_scan_actions_scan ON scan_actions(scan_id, rank);
CREATE INDEX IF NOT EXISTS idx_scan_actions_status ON scan_actions(scan_id, status);

CREATE TABLE IF NOT EXISTS scan_compare (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  base_scan TEXT NOT NULL,
  head_scan TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(base_scan, head_scan)
);

CREATE TABLE IF NOT EXISTS analysis_settings (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  dead_code_min_confidence TEXT NOT NULL DEFAULT 'low' CHECK (dead_code_min_confidence IN ('high', 'medium', 'low')),
  duplicate_block_lines INTEGER NOT NULL DEFAULT 6,
  skip_tests_in_duplicates INTEGER NOT NULL DEFAULT 1,
  weights_json TEXT NOT NULL DEFAULT '{}',
  grade_bands_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO analysis_settings (id) VALUES ('default');

