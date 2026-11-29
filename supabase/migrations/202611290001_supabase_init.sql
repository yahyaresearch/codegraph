-- Production PostgreSQL / Supabase Migration for CodeGraph Observatory
-- Includes multi-stage pipeline persistence, symbol/call graphs, Halstead metrics,
-- SARIF v2.1.0 exports, custom policy rules, indexes, triggers, and Row Level Security.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.analysis_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    project_name TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    branch_name TEXT NOT NULL,
    total_files INTEGER NOT NULL CHECK (total_files >= 0),
    total_logical_loc INTEGER NOT NULL CHECK (total_logical_loc >= 0),
    total_comment_lines INTEGER NOT NULL CHECK (total_comment_lines >= 0),
    cycle_count INTEGER NOT NULL CHECK (cycle_count >= 0),
    violation_count INTEGER NOT NULL CHECK (violation_count >= 0),
    avg_maintainability_index DOUBLE PRECISION NOT NULL DEFAULT 100.0,
    duplication_pct DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);
CREATE INDEX IF NOT EXISTS idx_pg_runs_project_created ON public.analysis_runs (project_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_runs_owner ON public.analysis_runs (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.module_nodes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    layer_tag TEXT NOT NULL,
    logical_loc INTEGER NOT NULL CHECK (logical_loc >= 0),
    comment_lines INTEGER NOT NULL CHECK (comment_lines >= 0),
    cyclomatic_complexity INTEGER NOT NULL CHECK (cyclomatic_complexity >= 1),
    fan_in INTEGER NOT NULL CHECK (fan_in >= 0),
    fan_out INTEGER NOT NULL CHECK (fan_out >= 0),
    content_sha256 TEXT NOT NULL,
    UNIQUE (run_id, file_path)
);
CREATE INDEX IF NOT EXISTS idx_pg_nodes_run_layer ON public.module_nodes (run_id, layer_tag);

CREATE TABLE IF NOT EXISTS public.dependency_edges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    source_path TEXT NOT NULL,
    target_path TEXT NOT NULL,
    import_kind TEXT NOT NULL CHECK (import_kind IN ('STATIC', 'TYPE_ONLY', 'DYNAMIC'))
);
CREATE INDEX IF NOT EXISTS idx_pg_edges_run_source ON public.dependency_edges (run_id, source_path);
CREATE INDEX IF NOT EXISTS idx_pg_edges_run_target ON public.dependency_edges (run_id, target_path);

CREATE TABLE IF NOT EXISTS public.detected_cycles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    cycle_nodes JSONB NOT NULL,
    node_count INTEGER NOT NULL CHECK (node_count >= 1)
);
CREATE INDEX IF NOT EXISTS idx_pg_cycles_run ON public.detected_cycles (run_id);

CREATE TABLE IF NOT EXISTS public.rule_violations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'architecture',
    severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARN', 'ERROR')),
    source_path TEXT NOT NULL,
    target_path TEXT,
    line_number INTEGER NOT NULL DEFAULT 1,
    message TEXT NOT NULL,
    remediation TEXT
);
CREATE INDEX IF NOT EXISTS idx_pg_violations_run_severity ON public.rule_violations (run_id, severity);

CREATE TABLE IF NOT EXISTS public.symbol_definitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    symbol_name TEXT NOT NULL,
    symbol_kind TEXT NOT NULL CHECK (symbol_kind IN ('class', 'interface', 'type', 'function', 'method', 'const')),
    parent_symbol TEXT,
    is_exported BOOLEAN NOT NULL DEFAULT FALSE,
    has_jsdoc BOOLEAN NOT NULL DEFAULT FALSE,
    line_number INTEGER NOT NULL CHECK (line_number >= 1),
    end_line_number INTEGER NOT NULL CHECK (end_line_number >= 1),
    param_count INTEGER NOT NULL DEFAULT 0 CHECK (param_count >= 0),
    signature_text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pg_symbols_run_file ON public.symbol_definitions (run_id, file_path);
CREATE INDEX IF NOT EXISTS idx_pg_symbols_run_name ON public.symbol_definitions (run_id, symbol_name);

CREATE TABLE IF NOT EXISTS public.call_references (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    source_path TEXT NOT NULL,
    caller_symbol TEXT,
    callee_name TEXT NOT NULL,
    target_path TEXT,
    line_number INTEGER NOT NULL CHECK (line_number >= 1),
    call_kind TEXT NOT NULL CHECK (call_kind IN ('CALL', 'METHOD_CALL', 'CONSTRUCT'))
);
CREATE INDEX IF NOT EXISTS idx_pg_calls_run_callee ON public.call_references (run_id, callee_name);

CREATE TABLE IF NOT EXISTS public.module_halstead_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    distinct_operators INTEGER NOT NULL,
    distinct_operands INTEGER NOT NULL,
    total_operators INTEGER NOT NULL,
    total_operands INTEGER NOT NULL,
    vocabulary INTEGER NOT NULL,
    program_length INTEGER NOT NULL,
    volume DOUBLE PRECISION NOT NULL,
    difficulty DOUBLE PRECISION NOT NULL,
    effort DOUBLE PRECISION NOT NULL,
    estimated_bugs DOUBLE PRECISION NOT NULL,
    maintainability_index DOUBLE PRECISION NOT NULL,
    grade TEXT NOT NULL CHECK (grade IN ('A', 'B', 'C', 'D', 'F')),
    UNIQUE (run_id, file_path)
);

CREATE TABLE IF NOT EXISTS public.sarif_exports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES public.analysis_runs(id) ON DELETE CASCADE,
    schema_version TEXT NOT NULL DEFAULT '2.1.0',
    tool_name TEXT NOT NULL DEFAULT 'CodeGraph',
    tool_version TEXT NOT NULL,
    result_count INTEGER NOT NULL CHECK (result_count >= 0),
    error_count INTEGER NOT NULL CHECK (error_count >= 0),
    warning_count INTEGER NOT NULL CHECK (warning_count >= 0),
    sarif_payload JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);
CREATE INDEX IF NOT EXISTS idx_pg_sarif_run ON public.sarif_exports (run_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.custom_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    rule_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('architecture', 'complexity', 'maintainability', 'documentation', 'security', 'custom')),
    severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARN', 'ERROR')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE OR REPLACE FUNCTION public.set_updated_at_timestamp()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = timezone('utc', now());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_custom_rules_updated_at ON public.custom_rules;
CREATE TRIGGER trg_custom_rules_updated_at
    BEFORE UPDATE ON public.custom_rules FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at_timestamp();

CREATE OR REPLACE FUNCTION public.can_access_run(target_run_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.analysis_runs r
        WHERE r.id = target_run_id AND (r.owner_id IS NULL OR r.owner_id = auth.uid())
    );
$$;

ALTER TABLE public.analysis_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.module_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dependency_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detected_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rule_violations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.symbol_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.module_halstead_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sarif_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "analysis_runs_select" ON public.analysis_runs FOR SELECT TO authenticated USING (owner_id IS NULL OR owner_id = auth.uid());
CREATE POLICY "analysis_runs_insert" ON public.analysis_runs FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE POLICY "analysis_runs_delete" ON public.analysis_runs FOR DELETE TO authenticated USING (owner_id = auth.uid());

CREATE POLICY "module_nodes_select" ON public.module_nodes FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "dependency_edges_select" ON public.dependency_edges FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "detected_cycles_select" ON public.detected_cycles FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "rule_violations_select" ON public.rule_violations FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "symbol_definitions_select" ON public.symbol_definitions FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "call_references_select" ON public.call_references FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "module_halstead_select" ON public.module_halstead_metrics FOR SELECT TO authenticated USING (public.can_access_run(run_id));
CREATE POLICY "sarif_exports_select" ON public.sarif_exports FOR SELECT TO authenticated USING (public.can_access_run(run_id));

CREATE POLICY "custom_rules_select" ON public.custom_rules FOR SELECT TO authenticated USING (owner_id IS NULL OR owner_id = auth.uid());
CREATE POLICY "custom_rules_manage" ON public.custom_rules FOR ALL TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
