-- Schema for codegraph static dependency analysis, Tarjan cycle reports,
-- cyclomatic complexity metrics, architectural boundary checks, and historical snapshots.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS analysis_runs (
    id TEXT PRIMARY KEY,
    project_name TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    branch_name TEXT NOT NULL,
    total_files INTEGER NOT NULL,
    total_logical_loc INTEGER NOT NULL,
    total_comment_lines INTEGER NOT NULL,
    cycle_count INTEGER NOT NULL,
    violation_count INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runs_project ON analysis_runs (project_name, created_at);

CREATE TABLE IF NOT EXISTS module_nodes (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    layer_tag TEXT NOT NULL,
    logical_loc INTEGER NOT NULL,
    comment_lines INTEGER NOT NULL,
    cyclomatic_complexity INTEGER NOT NULL,
    fan_in INTEGER NOT NULL,
    fan_out INTEGER NOT NULL,
    content_sha256 TEXT NOT NULL,
    UNIQUE (run_id, file_path)
);

CREATE TABLE IF NOT EXISTS dependency_edges (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    source_path TEXT NOT NULL,
    target_path TEXT NOT NULL,
    import_kind TEXT NOT NULL CHECK (import_kind IN ('STATIC', 'TYPE_ONLY', 'DYNAMIC'))
);

CREATE INDEX IF NOT EXISTS idx_edges_run ON dependency_edges (run_id);

CREATE TABLE IF NOT EXISTS detected_cycles (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    cycle_nodes_json TEXT NOT NULL,
    node_count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_violations (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('WARN', 'ERROR')),
    source_path TEXT NOT NULL,
    target_path TEXT,
    message TEXT NOT NULL
);

