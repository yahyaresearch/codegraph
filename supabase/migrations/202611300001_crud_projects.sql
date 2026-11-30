-- Supabase / PostgreSQL Migration: Monitored Projects, Ignore Patterns, and Team Owners
-- Includes indexes and Row Level Security (RLS) policies.

CREATE TABLE IF NOT EXISTS public.monitored_projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    name TEXT NOT NULL UNIQUE,
    repo_path TEXT NOT NULL,
    default_branch TEXT NOT NULL DEFAULT 'main',
    owner_team TEXT NOT NULL DEFAULT 'platform',
    scan_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);
CREATE INDEX IF NOT EXISTS idx_pg_monitored_projects_enabled
    ON public.monitored_projects (scan_enabled, name);

CREATE TABLE IF NOT EXISTS public.ignore_patterns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    pattern TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'project', 'rule')),
    reason TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);
CREATE INDEX IF NOT EXISTS idx_pg_ignore_patterns_enabled
    ON public.ignore_patterns (enabled, scope);

CREATE TABLE IF NOT EXISTS public.team_owners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    team_name TEXT NOT NULL UNIQUE,
    lead_email TEXT NOT NULL,
    layer_scope TEXT NOT NULL DEFAULT 'all',
    slack_channel TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);
CREATE INDEX IF NOT EXISTS idx_pg_team_owners_name
    ON public.team_owners (team_name);

ALTER TABLE public.monitored_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ignore_patterns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_owners ENABLE ROW LEVEL SECURITY;

CREATE POLICY "monitored_projects_select_authenticated"
    ON public.monitored_projects FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "monitored_projects_modify_own"
    ON public.monitored_projects FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "ignore_patterns_select_authenticated"
    ON public.ignore_patterns FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "ignore_patterns_modify_own"
    ON public.ignore_patterns FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "team_owners_select_authenticated"
    ON public.team_owners FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "team_owners_modify_own"
    ON public.team_owners FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());
