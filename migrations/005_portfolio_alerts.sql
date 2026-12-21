-- Migration 005: Multi-Repo Portfolios, Portfolio Members, Alert Webhooks, and Quality Badges
-- Powers Portfolio Health aggregation, Webhook notifications, and SVG/Markdown/HTML Badge exports.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS repo_portfolios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner_team TEXT NOT NULL DEFAULT 'engineering',
    target_grade TEXT NOT NULL DEFAULT 'B' CHECK (target_grade IN ('A', 'B', 'C', 'D', 'F')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_repo_portfolios_name
    ON repo_portfolios (name, updated_at DESC);

CREATE TABLE IF NOT EXISTS portfolio_members (
    id TEXT PRIMARY KEY,
    portfolio_id TEXT NOT NULL REFERENCES repo_portfolios(id) ON DELETE CASCADE,
    repo_id TEXT NOT NULL REFERENCES connected_repos(id) ON DELETE CASCADE,
    weight REAL NOT NULL DEFAULT 1.0 CHECK (weight > 0.0 AND weight <= 10.0),
    role TEXT NOT NULL DEFAULT 'service' CHECK (role IN ('core', 'service', 'library', 'frontend', 'cli', 'infra')),
    added_at TEXT NOT NULL,
    UNIQUE (portfolio_id, repo_id)
);

CREATE INDEX IF NOT EXISTS idx_portfolio_members_portfolio
    ON portfolio_members (portfolio_id, added_at DESC);

CREATE INDEX IF NOT EXISTS idx_portfolio_members_repo
    ON portfolio_members (repo_id);

CREATE TABLE IF NOT EXISTS alert_webhooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target_url TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'generic' CHECK (provider IN ('slack', 'discord', 'teams', 'generic')),
    portfolio_id TEXT REFERENCES repo_portfolios(id) ON DELETE SET NULL,
    repo_id TEXT REFERENCES connected_repos(id) ON DELETE SET NULL,
    min_grade_threshold TEXT NOT NULL DEFAULT 'C' CHECK (min_grade_threshold IN ('A', 'B', 'C', 'D', 'F')),
    notify_on_cycle INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_cycle IN (0, 1)),
    notify_on_grade_drop INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_grade_drop IN (0, 1)),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    secret_token TEXT NOT NULL DEFAULT '',
    last_triggered_at TEXT DEFAULT NULL,
    last_status_code INTEGER DEFAULT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alert_webhooks_enabled
    ON alert_webhooks (enabled, provider);

CREATE TABLE IF NOT EXISTS quality_badges (
    id TEXT PRIMARY KEY,
    repo_id TEXT REFERENCES connected_repos(id) ON DELETE CASCADE,
    portfolio_id TEXT REFERENCES repo_portfolios(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT 'codegraph',
    style TEXT NOT NULL DEFAULT 'flat' CHECK (style IN ('flat', 'flat-square', 'plastic', 'for-the-badge')),
    grade TEXT NOT NULL DEFAULT 'N/A' CHECK (grade IN ('A', 'B', 'C', 'D', 'F', 'N/A')),
    score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
    svg_markup TEXT NOT NULL,
    markdown_snippet TEXT NOT NULL,
    html_snippet TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quality_badges_repo
    ON quality_badges (repo_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_quality_badges_portfolio
    ON quality_badges (portfolio_id, updated_at DESC);
