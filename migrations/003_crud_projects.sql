-- Migration 003: Monitored Projects, Ignore Patterns, and Team Owners for full CRUD management.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS monitored_projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    repo_path TEXT NOT NULL,
    default_branch TEXT NOT NULL DEFAULT 'main',
    owner_team TEXT NOT NULL DEFAULT 'platform',
    scan_enabled INTEGER NOT NULL DEFAULT 1 CHECK (scan_enabled IN (0, 1)),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_monitored_projects_enabled
    ON monitored_projects (scan_enabled, name);

CREATE TABLE IF NOT EXISTS ignore_patterns (
    id TEXT PRIMARY KEY,
    pattern TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'project', 'rule')),
    reason TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ignore_patterns_enabled
    ON ignore_patterns (enabled, scope);

CREATE TABLE IF NOT EXISTS team_owners (
    id TEXT PRIMARY KEY,
    team_name TEXT NOT NULL UNIQUE,
    lead_email TEXT NOT NULL,
    layer_scope TEXT NOT NULL DEFAULT 'all',
    slack_channel TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_team_owners_name
    ON team_owners (team_name);
