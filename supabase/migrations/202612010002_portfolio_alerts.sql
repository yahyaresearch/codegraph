-- Supabase / PostgreSQL Migration: Multi-Repo Portfolios, Portfolio Members, Alert Webhooks, and Quality Badges
-- Includes indexes and Row Level Security (RLS) policies.

CREATE TABLE IF NOT EXISTS public.repo_portfolios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner_team TEXT NOT NULL DEFAULT 'engineering',
    target_grade TEXT NOT NULL DEFAULT 'B' CHECK (target_grade IN ('A', 'B', 'C', 'D', 'F')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_repo_portfolios_name
    ON public.repo_portfolios (name, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.portfolio_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    portfolio_id UUID NOT NULL REFERENCES public.repo_portfolios(id) ON DELETE CASCADE,
    repo_id UUID NOT NULL REFERENCES public.connected_repos(id) ON DELETE CASCADE,
    weight DOUBLE PRECISION NOT NULL DEFAULT 1.0 CHECK (weight > 0.0 AND weight <= 10.0),
    role TEXT NOT NULL DEFAULT 'service' CHECK (role IN ('core', 'service', 'library', 'frontend', 'cli', 'infra')),
    added_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    UNIQUE (portfolio_id, repo_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_portfolio_members_portfolio
    ON public.portfolio_members (portfolio_id, added_at DESC);

CREATE TABLE IF NOT EXISTS public.alert_webhooks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    target_url TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'generic' CHECK (provider IN ('slack', 'discord', 'teams', 'generic')),
    portfolio_id UUID REFERENCES public.repo_portfolios(id) ON DELETE SET NULL,
    repo_id UUID REFERENCES public.connected_repos(id) ON DELETE SET NULL,
    min_grade_threshold TEXT NOT NULL DEFAULT 'C' CHECK (min_grade_threshold IN ('A', 'B', 'C', 'D', 'F')),
    notify_on_cycle BOOLEAN NOT NULL DEFAULT TRUE,
    notify_on_grade_drop BOOLEAN NOT NULL DEFAULT TRUE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    secret_token TEXT NOT NULL DEFAULT '',
    last_triggered_at TIMESTAMPTZ DEFAULT NULL,
    last_status_code INTEGER DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_alert_webhooks_enabled
    ON public.alert_webhooks (enabled, provider);

CREATE TABLE IF NOT EXISTS public.quality_badges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    repo_id UUID REFERENCES public.connected_repos(id) ON DELETE CASCADE,
    portfolio_id UUID REFERENCES public.repo_portfolios(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT 'codegraph',
    style TEXT NOT NULL DEFAULT 'flat' CHECK (style IN ('flat', 'flat-square', 'plastic', 'for-the-badge')),
    grade TEXT NOT NULL DEFAULT 'N/A' CHECK (grade IN ('A', 'B', 'C', 'D', 'F', 'N/A')),
    score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
    svg_markup TEXT NOT NULL,
    markdown_snippet TEXT NOT NULL,
    html_snippet TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_pg_quality_badges_repo
    ON public.quality_badges (repo_id, updated_at DESC);

ALTER TABLE public.repo_portfolios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quality_badges ENABLE ROW LEVEL SECURITY;

CREATE POLICY "repo_portfolios_select_authenticated"
    ON public.repo_portfolios FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "repo_portfolios_modify_own"
    ON public.repo_portfolios FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "portfolio_members_select_authenticated"
    ON public.portfolio_members FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "portfolio_members_modify_own"
    ON public.portfolio_members FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "alert_webhooks_select_authenticated"
    ON public.alert_webhooks FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "alert_webhooks_modify_own"
    ON public.alert_webhooks FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());

CREATE POLICY "quality_badges_select_authenticated"
    ON public.quality_badges FOR SELECT
    TO authenticated
    USING (owner_id IS NULL OR owner_id = auth.uid());

CREATE POLICY "quality_badges_modify_own"
    ON public.quality_badges FOR ALL
    TO authenticated
    USING (owner_id = auth.uid())
    WITH CHECK (owner_id = auth.uid());
