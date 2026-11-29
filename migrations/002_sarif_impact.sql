-- Migration 002: Symbol definitions, call-site references, Halstead/Maintainability metrics,
-- SARIF v2.1.0 export records, and persistent custom rule definitions.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS symbol_definitions (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    symbol_name TEXT NOT NULL,
    symbol_kind TEXT NOT NULL CHECK (
        symbol_kind IN ('class', 'interface', 'type', 'function', 'method', 'const')
    ),
    parent_symbol TEXT,
    is_exported INTEGER NOT NULL CHECK (is_exported IN (0, 1)),
    has_jsdoc INTEGER NOT NULL CHECK (has_jsdoc IN (0, 1)),
    line_number INTEGER NOT NULL,
    end_line_number INTEGER NOT NULL,
    param_count INTEGER NOT NULL DEFAULT 0,
    signature_text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_symbols_run_file
    ON symbol_definitions (run_id, file_path);

CREATE INDEX IF NOT EXISTS idx_symbols_run_name
    ON symbol_definitions (run_id, symbol_name);

CREATE TABLE IF NOT EXISTS call_references (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    source_path TEXT NOT NULL,
    caller_symbol TEXT,
    callee_name TEXT NOT NULL,
    target_path TEXT,
    line_number INTEGER NOT NULL,
    call_kind TEXT NOT NULL CHECK (call_kind IN ('CALL', 'METHOD_CALL', 'CONSTRUCT'))
);

CREATE INDEX IF NOT EXISTS idx_calls_run_source
    ON call_references (run_id, source_path);

CREATE INDEX IF NOT EXISTS idx_calls_run_callee
    ON call_references (run_id, callee_name);

CREATE TABLE IF NOT EXISTS module_halstead_metrics (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    distinct_operators INTEGER NOT NULL,
    distinct_operands INTEGER NOT NULL,
    total_operators INTEGER NOT NULL,
    total_operands INTEGER NOT NULL,
    vocabulary INTEGER NOT NULL,
    program_length INTEGER NOT NULL,
    volume REAL NOT NULL,
    difficulty REAL NOT NULL,
    effort REAL NOT NULL,
    estimated_bugs REAL NOT NULL,
    maintainability_index REAL NOT NULL,
    grade TEXT NOT NULL CHECK (grade IN ('A', 'B', 'C', 'D', 'F')),
    UNIQUE (run_id, file_path)
);

CREATE INDEX IF NOT EXISTS idx_halstead_run
    ON module_halstead_metrics (run_id);

CREATE TABLE IF NOT EXISTS sarif_exports (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
    schema_version TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    tool_version TEXT NOT NULL,
    result_count INTEGER NOT NULL,
    error_count INTEGER NOT NULL,
    warning_count INTEGER NOT NULL,
    sarif_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sarif_run_created
    ON sarif_exports (run_id, created_at);

CREATE TABLE IF NOT EXISTS custom_rules (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (
        category IN ('architecture', 'complexity', 'maintainability', 'documentation', 'security', 'custom')
    ),
    severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARN', 'ERROR')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    config_json TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custom_rules_enabled
    ON custom_rules (enabled, category);
