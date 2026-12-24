import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { compareGitRefs } from '../git/branch_compare.ts';
import { computeBusFactor } from '../git/bus_factor.ts';
import { deepenAndRecollectHistory } from '../git/deepen_history.ts';
import { collectGitHistory } from '../git/history_collector.ts';
import type { WorkspaceManager } from '../intake/workspace_manager.ts';
import type { JobRunner } from '../jobs/job_runner.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { enumRule, numberRule, parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';

export interface GitRouteDeps {
  db: DatabaseSync;
  workspaces: WorkspaceManager;
  jobs: JobRunner;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  requestId: string;
}

function resolveScanRepoDir(db: DatabaseSync, workspaces: WorkspaceManager, scanId: string): { repoDir: string; allowedRoot: string | undefined } | null {
  const row = db
    .prepare(`SELECT src.kind, src.origin FROM scans s JOIN sources src ON src.id = s.source_id WHERE s.id = ?`)
    .get(scanId) as { kind?: string; origin?: string } | undefined;
  if (!row) return null;
  if (row.kind === 'folder' && row.origin && existsSync(row.origin)) {
    return { repoDir: row.origin, allowedRoot: row.origin };
  }
  const wsPath = workspaces.getWorkspacePath(scanId);
  const repoDir = join(wsPath, 'repo');
  if (existsSync(repoDir)) return { repoDir, allowedRoot: wsPath };
  return null;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

export async function handleGitRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: GitRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/git/')) return false;

  // POST /api/git/:scanId/deepen or /recollect
  const jobMatch = /^\/api\/git\/([^/]+)\/(deepen|recollect)$/.exec(pathname);
  if (jobMatch && method === 'POST') {
    requirePermission(deps.session, 'scans');
    const scanId = decodeURIComponent(jobMatch[1]);
    const action = jobMatch[2];
    const resolved = resolveScanRepoDir(deps.db, deps.workspaces, scanId);
    if (!resolved) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Local repository folder not found for this scan.', requestId: deps.requestId });
      return true;
    }

    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      mode: enumRule(['full', 'deepen'] as const, { required: false, defaultValue: 'full' }),
      deepenBy: numberRule({ required: false, min: 50, max: 5000, defaultValue: 500 }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid input.', requestId: deps.requestId });
      return true;
    }

    const job = deps.jobs.enqueue({
      kind: action === 'deepen' ? 'git-deepen' : 'git-recollect',
      title: action === 'deepen' ? 'Fetch full Git history' : 'Recollect Git insights',
      createdBy: deps.session?.user.id ?? null,
      meta: { scanId, action, mode: parsed.value.mode },
      handler: async (ctx) => {
        if (action === 'deepen') {
          const out = await deepenAndRecollectHistory({
            db: deps.db,
            scanId,
            repoDir: resolved.repoDir,
            allowedRoot: resolved.allowedRoot,
            mode: parsed.value.mode,
            deepenBy: parsed.value.deepenBy,
            ctx,
          });
          return { scanId, ...out };
        }
        const out = await collectGitHistory({
          db: deps.db,
          scanId,
          repoDir: resolved.repoDir,
          allowedRoot: resolved.allowedRoot,
          onProgress: (pct, msg) => ctx.updateProgress({ stage: 'history', percent: pct, message: msg }),
        });
        return { scanId, ...out };
      },
    });

    deps.sendJson(res, 202, { jobId: job.id, scanId });
    return true;
  }

  // POST /api/git/:scanId/branch-compare
  const cmpMatch = /^\/api\/git\/([^/]+)\/branch-compare$/.exec(pathname);
  if (cmpMatch && (method === 'POST' || method === 'GET')) {
    requirePermission(deps.session, 'findings');
    const scanId = decodeURIComponent(cmpMatch[1]);
    const resolved = resolveScanRepoDir(deps.db, deps.workspaces, scanId);
    if (!resolved) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Local repository folder not available for branch compare.', requestId: deps.requestId });
      return true;
    }
    const body = method === 'POST' ? await deps.readJsonBody(req) : {};
    const baseRef = String(body.baseRef ?? parsedUrl.searchParams.get('base') ?? '').trim();
    const headRef = String(body.headRef ?? parsedUrl.searchParams.get('head') ?? '').trim();
    const parsed = validateObject({ baseRef, headRef }, {
      baseRef: stringRule({ min: 1, max: 160 }),
      headRef: stringRule({ min: 1, max: 160 }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'Both baseRef and headRef are required.', requestId: deps.requestId });
      return true;
    }
    try {
      const result = await compareGitRefs({
        db: deps.db,
        scanId,
        repoDir: resolved.repoDir,
        allowedRoot: resolved.allowedRoot,
        baseRef: parsed.value.baseRef,
        headRef: parsed.value.headRef,
      });
      deps.sendJson(res, 200, result);
    } catch (err) {
      deps.sendJson(res, 400, { code: 'GIT_COMPARE_ERROR', message: err instanceof Error ? err.message : String(err), requestId: deps.requestId });
    }
    return true;
  }

  // GET /api/git/:scanId/authors/:authorKey
  const authorDetailMatch = /^\/api\/git\/([^/]+)\/authors\/([^/]+)$/.exec(pathname);
  if (authorDetailMatch && method === 'GET') {
    requirePermission(deps.session, 'findings');
    const scanId = decodeURIComponent(authorDetailMatch[1]);
    const authorKey = decodeURIComponent(authorDetailMatch[2]);
    const row = deps.db
      .prepare('SELECT * FROM git_authors WHERE scan_id = ? AND author_key = ?')
      .get(scanId, authorKey) as Record<string, unknown> | undefined;
    if (!row) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Contributor not found.', requestId: deps.requestId });
      return true;
    }
    const recentCommits = deps.db
      .prepare('SELECT sha, committed_at, subject, additions, deletions, files_changed, is_merge FROM git_commits WHERE scan_id = ? AND author_key = ? ORDER BY committed_at DESC LIMIT 30')
      .all(scanId, authorKey);
    deps.sendJson(res, 200, {
      author: {
        authorKey: String(row.author_key),
        name: String(row.name),
        emails: safeJson<string[]>(row.emails_json, []),
        commits: Number(row.commits),
        additions: Number(row.additions),
        deletions: Number(row.deletions),
        filesTouched: Number(row.files_touched),
        firstCommitAt: row.first_commit_at,
        lastCommitAt: row.last_commit_at,
        isBot: Number(row.is_bot) === 1,
        activeDays: Number(row.active_days),
        sharePct: Number(row.share_pct),
        streakDays: Number(row.streak_days),
        ...safeJson<Record<string, unknown>>(row.stats_json, {}),
      },
      recentCommits,
    });
    return true;
  }

  const getMatch = /^\/api\/git\/([^/]+)\/(overview|authors|commits|activity|heatmap|bus-factor|files|branches|tags|health)$/.exec(pathname);
  if (!getMatch || method !== 'GET') return false;

  requirePermission(deps.session, 'findings');
  const scanId = decodeURIComponent(getMatch[1]);
  const section = getMatch[2];
  const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 500);

  if (section === 'overview') {
    const repo = deps.db.prepare('SELECT * FROM git_repos WHERE scan_id = ?').get(scanId) as Record<string, unknown> | undefined;
    if (!repo) {
      deps.sendJson(res, 200, { available: false, reason: 'No local Git history recorded for this scan.' });
      return true;
    }
    const topAuthors = deps.db
      .prepare('SELECT author_key, name, commits, share_pct, is_bot FROM git_authors WHERE scan_id = ? ORDER BY commits DESC LIMIT 8')
      .all(scanId);
    const monthly = deps.db
      .prepare(`SELECT substr(day, 1, 7) AS period, SUM(commits) AS commits, SUM(additions) AS additions, SUM(deletions) AS deletions
                FROM git_daily WHERE scan_id = ? GROUP BY substr(day, 1, 7) ORDER BY period ASC`)
      .all(scanId);
    const tags = deps.db.prepare('SELECT name, sha, tagged_at FROM git_tags WHERE scan_id = ? ORDER BY tagged_at DESC LIMIT 12').all(scanId);
    deps.sendJson(res, 200, {
      available: true,
      repo: {
        scanId: String(repo.scan_id),
        headSha: String(repo.head_sha),
        defaultBranch: String(repo.default_branch),
        primaryTimezone: String(repo.primary_timezone),
        isShallow: Number(repo.is_shallow) === 1,
        commitCount: Number(repo.commit_count),
        authorCount: Number(repo.author_count),
        branchCount: Number(repo.branch_count),
        tagCount: Number(repo.tag_count),
        firstCommitAt: repo.first_commit_at,
        lastCommitAt: repo.last_commit_at,
        momentum: String(repo.momentum),
        momentumReason: String(repo.momentum_reason),
        busFactor: Number(repo.bus_factor),
        healthChecks: safeJson<Array<Record<string, unknown>>>(repo.health_checks_json, []),
        summary: safeJson<Record<string, unknown>>(repo.summary_json, {}),
        collectedAt: String(repo.collected_at),
      },
      topAuthors,
      monthly,
      tags,
    });
    return true;
  }

  if (section === 'authors') {
    const hideBots = parsedUrl.searchParams.get('hideBots') === '1';
    const activeOnly = parsedUrl.searchParams.get('activeOnly') === '1';
    const q = (parsedUrl.searchParams.get('q') ?? '').trim().toLowerCase();
    const rows = deps.db
      .prepare('SELECT * FROM git_authors WHERE scan_id = ? ORDER BY commits DESC, name ASC')
      .all(scanId) as Array<Record<string, unknown>>;
    const items = rows
      .map((r) => ({
        authorKey: String(r.author_key),
        name: String(r.name),
        emails: safeJson<string[]>(r.emails_json, []),
        commits: Number(r.commits),
        additions: Number(r.additions),
        deletions: Number(r.deletions),
        filesTouched: Number(r.files_touched),
        firstCommitAt: r.first_commit_at,
        lastCommitAt: r.last_commit_at,
        isBot: Number(r.is_bot) === 1,
        activeDays: Number(r.active_days),
        sharePct: Number(r.share_pct),
        streakDays: Number(r.streak_days),
        ...safeJson<Record<string, unknown>>(r.stats_json, {}),
      }))
      .filter((a) => (!hideBots || !a.isBot))
      .filter((a) => (!activeOnly || Boolean((a as { activeLast90d?: boolean }).activeLast90d)))
      .filter((a) => (!q || a.name.toLowerCase().includes(q) || a.emails.some((e) => e.toLowerCase().includes(q))));
    deps.sendJson(res, 200, { items, total: items.length });
    return true;
  }

  if (section === 'commits') {
    const q = (parsedUrl.searchParams.get('q') ?? '').trim();
    const author = (parsedUrl.searchParams.get('author') ?? '').trim();
    const from = (parsedUrl.searchParams.get('from') ?? '').trim();
    const to = (parsedUrl.searchParams.get('to') ?? '').trim();
    const where = ['c.scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (q) { where.push('(c.subject LIKE ? OR c.sha LIKE ?)'); args.push(`%${q}%`, `${q}%`); }
    if (author) { where.push('c.author_key = ?'); args.push(author); }
    if (from) { where.push('c.committed_at >= ?'); args.push(from); }
    if (to) { where.push('c.committed_at <= ?'); args.push(`${to}T23:59:59Z`); }

    const total = Number((deps.db.prepare(`SELECT COUNT(*) AS c FROM git_commits c WHERE ${where.join(' AND ')}`).get(...args) as { c?: number })?.c ?? 0);
    const items = deps.db
      .prepare(
        `SELECT c.sha, c.author_key, COALESCE(a.name, 'Unknown') AS author_name, c.committed_at, c.subject,
                c.additions, c.deletions, c.files_changed, c.is_merge
         FROM git_commits c
         LEFT JOIN git_authors a ON a.scan_id = c.scan_id AND a.author_key = c.author_key
         WHERE ${where.join(' AND ')}
         ORDER BY c.committed_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset);
    deps.sendJson(res, 200, { items, total, limit, offset });
    return true;
  }

  if (section === 'activity') {
    const daily = deps.db
      .prepare('SELECT day, commits, additions, deletions FROM git_daily WHERE scan_id = ? ORDER BY day ASC')
      .all(scanId);
    const repo = deps.db.prepare('SELECT momentum, momentum_reason, summary_json FROM git_repos WHERE scan_id = ?').get(scanId) as Record<string, unknown> | undefined;
    deps.sendJson(res, 200, {
      daily,
      momentum: String(repo?.momentum ?? 'unknown'),
      momentumReason: String(repo?.momentum_reason ?? ''),
      summary: safeJson<Record<string, unknown>>(repo?.summary_json, {}),
    });
    return true;
  }

  if (section === 'heatmap') {
    const tzMode = parsedUrl.searchParams.get('tz') === 'local' ? 'local' : 'utc';
    const rows = deps.db
      .prepare('SELECT weekday, hour, commits FROM git_hours WHERE scan_id = ? AND tz_mode = ?')
      .all(scanId, tzMode);
    const repo = deps.db.prepare('SELECT primary_timezone FROM git_repos WHERE scan_id = ?').get(scanId) as { primary_timezone?: string } | undefined;
    deps.sendJson(res, 200, { tzMode, primaryTimezone: repo?.primary_timezone ?? '+0000', cells: rows });
    return true;
  }

  if (section === 'bus-factor') {
    const fileRows = deps.db
      .prepare('SELECT path, commits, authors, top_author_key, top_author_share, last_changed_at, churn FROM git_file_stats WHERE scan_id = ?')
      .all(scanId) as Array<Record<string, unknown>>;
    const authorRows = deps.db
      .prepare('SELECT author_key, name, commits, is_bot FROM git_authors WHERE scan_id = ? ORDER BY commits DESC')
      .all(scanId) as Array<Record<string, unknown>>;
    const analysisMap = new Map<string, { complexity: number; fanIn: number }>();
    try {
      const mods = deps.db
        .prepare('SELECT path, complexity, fan_in FROM scan_modules WHERE scan_id = ?')
        .all(scanId) as Array<{ path?: string; complexity?: number; fan_in?: number }>;
      for (const m of mods) {
        analysisMap.set(String(m.path ?? ''), { complexity: Number(m.complexity ?? 0), fanIn: Number(m.fan_in ?? 0) });
      }
    } catch {
      // Optional analysis metrics.
    }

    const thRow = deps.db.prepare(`SELECT value FROM report_settings WHERE key = 'bus_factor_threshold_pct'`).get() as { value?: string } | undefined;
    const minRow = deps.db.prepare(`SELECT value FROM report_settings WHERE key = 'bus_factor_min_commits'`).get() as { value?: string } | undefined;

    const bf = computeBusFactor({
      fileStats: fileRows.map((r) => ({
        path: String(r.path),
        commits: Number(r.commits),
        authors: Number(r.authors),
        topAuthorKey: String(r.top_author_key),
        topAuthorShare: Number(r.top_author_share),
        lastChangedAt: String(r.last_changed_at ?? ''),
        churn: Number(r.churn),
      })),
      contributors: authorRows.map((a) => ({
        rank: 0,
        authorKey: String(a.author_key),
        name: String(a.name),
        emails: [],
        isBot: Number(a.is_bot) === 1,
        commits: Number(a.commits),
        sharePct: 0,
        additions: 0,
        deletions: 0,
        lineSharePct: 0,
        filesTouched: 0,
        firstCommitAt: null,
        lastCommitAt: null,
        activeDays: 0,
        longestStreakDays: 0,
        activeLast90d: false,
        sizeDistribution: { xs: 0, s: 0, m: 0, l: 0, xl: 0 },
        topFiles: [],
        weekdayPattern: [],
        hourPattern: [],
      })),
      analysisMap,
      thresholdPct: Number(thRow?.value ?? 80) || 80,
      minCommits: Number(minRow?.value ?? 5) || 5,
    });
    deps.sendJson(res, 200, bf);
    return true;
  }

  if (section === 'files') {
    const items = deps.db
      .prepare(
        `SELECT f.path, f.commits, f.authors, f.top_author_key, COALESCE(a.name, 'Unknown') AS top_author_name,
                f.top_author_share, f.last_changed_at, f.churn, f.additions, f.deletions
         FROM git_file_stats f
         LEFT JOIN git_authors a ON a.scan_id = f.scan_id AND a.author_key = f.top_author_key
         WHERE f.scan_id = ?
         ORDER BY f.commits DESC
         LIMIT ? OFFSET ?`,
      )
      .all(scanId, limit, offset);
    deps.sendJson(res, 200, { items, limit, offset });
    return true;
  }

  if (section === 'branches') {
    const items = deps.db
      .prepare('SELECT name, sha, is_default, ahead, behind, last_commit_at FROM git_branches WHERE scan_id = ? ORDER BY is_default DESC, last_commit_at DESC')
      .all(scanId);
    deps.sendJson(res, 200, { items });
    return true;
  }

  if (section === 'tags') {
    const items = deps.db
      .prepare('SELECT name, sha, tagged_at FROM git_tags WHERE scan_id = ? ORDER BY tagged_at DESC')
      .all(scanId);
    deps.sendJson(res, 200, { items });
    return true;
  }

  if (section === 'health') {
    const repo = deps.db.prepare('SELECT health_checks_json FROM git_repos WHERE scan_id = ?').get(scanId) as { health_checks_json?: string } | undefined;
    deps.sendJson(res, 200, { checks: safeJson<Array<Record<string, unknown>>>(repo?.health_checks_json, []) });
    return true;
  }

  return false;
}
