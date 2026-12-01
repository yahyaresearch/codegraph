-- Migration 004: Connected Repositories, Health Summaries, Action Items, and Scan Schedules
-- Powers the Easy Connect & Plain-English Health Grade workflow.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS connected_repos (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('github', 'local', 'paste')),
    source_url TEXT NOT NULL DEFAULT '',
    local_path TEXT NOT NULL DEFAULT '',
    branch TEXT NOT NULL DEFAULT 'main',
    last_run_id TEXT DEFAULT NULL,
    last_grade TEXT NOT NULL DEFAULT 'N/A' CHECK (last_grade IN ('A', 'B', 'C', 'D', 'F', 'N/A')),
    last_score INTEGER NOT NULL DEFAULT 0 CHECK (last_score >= 0 AND last_score <= 100),
    status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'scanning', 'error')),
    error_message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_connected_repos_source_type
    ON connected_repos (source_type, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_connected_repos_last_grade
    ON connected_repos (last_grade, last_score DESC);

CREATE TABLE IF NOT EXISTS health_summaries (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL UNIQUE,
    repo_id TEXT REFERENCES connected_repos(id) ON DELETE SET NULL,
    grade TEXT NOT NULL CHECK (grade IN ('A', 'B', 'C', 'D', 'F')),
    numeric_score INTEGER NOT NULL CHECK (numeric_score >= 0 AND numeric_score <= 100),
    headline TEXT NOT NULL,
    summary_text TEXT NOT NULL,
    total_files INTEGER NOT NULL DEFAULT 0,
    total_lines INTEGER NOT NULL DEFAULT 0,
    cycle_count INTEGER NOT NULL DEFAULT 0,
    unused_file_count INTEGER NOT NULL DEFAULT 0,
    high_risk_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0,
    unused_files_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_health_summaries_run
    ON health_summaries (run_id);

CREATE INDEX IF NOT EXISTS idx_health_summaries_repo
    ON health_summaries (repo_id, created_at DESC);

CREATE TABLE IF NOT EXISTS action_items (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    repo_id TEXT REFERENCES connected_repos(id) ON DELETE SET NULL,
    priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    category TEXT NOT NULL DEFAULT 'general',
    title TEXT NOT NULL,
    plain_english TEXT NOT NULL,
    file_path TEXT NOT NULL DEFAULT '',
    line_number INTEGER NOT NULL DEFAULT 0,
    effort_label TEXT NOT NULL DEFAULT '10 min',
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_action_items_run
    ON action_items (run_id, priority, completed);

CREATE TABLE IF NOT EXISTS scan_schedules (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES connected_repos(id) ON DELETE CASCADE,
    frequency TEXT NOT NULL DEFAULT 'manual' CHECK (frequency IN ('manual', 'daily', 'weekly')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    last_scan_at TEXT DEFAULT NULL,
    next_scan_at TEXT DEFAULT NULL,
    notify_on_drop INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_drop IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scan_schedules_repo
    ON scan_schedules (repo_id, enabled);
