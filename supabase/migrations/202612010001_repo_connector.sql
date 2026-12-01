-- Supabase / PostgreSQL Migration: Connected Repositories, Health Summaries, Action Items, and Scan Schedules
-- Includes indexes and Row Level Security (RLS) policies.

CREATE TABLE IF NOT EXISTS public.connected_repos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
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
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_connected_repos_source_type
    ON public.connected_repos (source_type, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.health_summaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    run_id TEXT NOT NULL UNIQUE,
    repo_id UUID REFERENCES public.connected_repos(id) ON DELETE SET NULL,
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
    unused_files_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_health_summaries_run
    ON public.health_summaries (run_id);

CREATE TABLE IF NOT EXISTS public.action_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    run_id TEXT NOT NULL,
    repo_id UUID REFERENCES public.connected_repos(id) ON DELETE SET NULL,
    priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    category TEXT NOT NULL DEFAULT 'general',
    title TEXT NOT NULL,
    plain_english TEXT NOT NULL,
    file_path TEXT NOT NULL DEFAULT '',
    line_number INTEGER NOT NULL DEFAULT 0,
    effort_label TEXT NOT NULL DEFAULT '10 min',
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_action_items_run
    ON public.action_items (run_id, priority, completed);

CREATE TABLE IF NOT EXISTS public.scan_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    repo_id UUID NOT NULL REFERENCES public.connected_repos(id) ON DELETE CASCADE,
    frequency TEXT NOT NULL DEFAULT 'manual' CHECK (frequency IN ('manual', 'daily', 'weekly')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_scan_at TIMESTAMPTZ DEFAULT NULL,
    next_scan_at TIMESTAMPTZ DEFAULT NULL,
    notify_on_drop BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_scan_schedules_repo
    ON public.scan_schedules (repo_id, enabled);

ALTER TABLE public.connected_repos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.action_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_schedules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "connected_repos_select_authenticated"
    ON public.connected_repos FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "connected_repos_modify_own"
    ON public.connected_repos FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "health_summaries_select_authenticated"
    ON public.health_summaries FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "health_summaries_modify_own"
    ON public.health_summaries FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "action_items_select_authenticated"
    ON public.action_items FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "action_items_modify_own"
    ON public.action_items FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "scan_schedules_select_authenticated"
    ON public.scan_schedules FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "scan_schedules_modify_own"
    ON public.scan_schedules FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());
