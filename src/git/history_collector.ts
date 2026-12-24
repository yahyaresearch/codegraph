import type { DatabaseSync } from 'node:sqlite';
import { computeActivityStats } from './activity_stats.ts';
import { computeBusFactor } from './bus_factor.ts';
import { computeContributorStats } from './contributor_stats.ts';
import { evaluateGitHealth } from './git_health.ts';
import {
  countCommits,
  getDefaultBranchName,
  getHeadSha,
  hasGitDirectory,
  isShallowRepository,
  runGit,
} from './git_runner.ts';
import { AuthorIdentityResolver, loadRepoMailmap } from './identity_merge.ts';
import {
  detectPrimaryTimezone,
  FIELD_SEP,
  parseForEachRefLines,
  shiftUtcIsoToTimezone,
  streamGitLog,
  type ParsedCommit,
} from './log_parser.ts';

export interface CollectGitHistoryOptions {
  db: DatabaseSync;
  scanId: string;
  repoDir: string;
  allowedRoot?: string;
  maxCommits?: number;
  timeoutMs?: number;
  busFactorThresholdPct?: number;
  busFactorMinCommits?: number;
  onProgress?: (percent: number, message: string) => void;
}

export interface CollectGitHistoryResult {
  collected: boolean;
  isShallow: boolean;
  commitCount: number;
  authorCount: number;
  branchCount: number;
  tagCount: number;
  momentum: string;
  busFactor: number;
}

interface BranchRow {
  name: string;
  sha: string;
  isDefault: boolean;
  ahead: number;
  behind: number;
  lastCommitAt: string;
}

interface TagRow {
  name: string;
  sha: string;
  taggedAt: string;
}

function readSettingInt(db: DatabaseSync, key: string, fallback: number): number {
  try {
    const row = db.prepare('SELECT value FROM report_settings WHERE key = ?').get(key) as { value?: string } | undefined;
    const n = Number.parseInt(String(row?.value ?? ''), 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

async function collectBranches(
  cwd: string,
  allowedRoot: string | undefined,
  defaultBranch: string,
  timeoutMs: number,
): Promise<BranchRow[]> {
  try {
    const res = await runGit(
      ['for-each-ref', '--sort=-committerdate', `--format=%(refname:short)${FIELD_SEP}%(objectname)${FIELD_SEP}%(committerdate:iso-strict)${FIELD_SEP}%(objecttype)`, 'refs/heads', 'refs/remotes/origin'],
      { cwd, allowedRoot, timeoutMs },
    );
    const parsed = parseForEachRefLines(res.stdout);
    const seen = new Set<string>();
    const branches: BranchRow[] = [];

    for (const item of parsed) {
      if (item.name === 'origin/HEAD' || item.name === 'origin') continue;
      const cleanName = item.name.replace(/^origin\//, '');
      if (seen.has(cleanName)) continue;
      seen.add(cleanName);
      if (branches.length >= 60) break;

      const isDefault = cleanName === defaultBranch;
      let ahead = 0;
      let behind = 0;
      if (!isDefault && defaultBranch) {
        try {
          const ab = await runGit(['rev-list', '--left-right', '--count', `${defaultBranch}...${item.name}`], { cwd, allowedRoot, timeoutMs: 8_000 });
          const [bStr, aStr] = ab.stdout.trim().split(/\s+/);
          behind = Number.parseInt(bStr ?? '0', 10) || 0;
          ahead = Number.parseInt(aStr ?? '0', 10) || 0;
        } catch {
          // Ignore unreachable comparison refs on shallow clones.
        }
      }
      branches.push({
        name: cleanName,
        sha: item.sha,
        isDefault,
        ahead,
        behind,
        lastCommitAt: item.dateIso,
      });
    }
    return branches;
  } catch {
    return [];
  }
}

async function collectTags(cwd: string, allowedRoot: string | undefined, timeoutMs: number): Promise<TagRow[]> {
  try {
    const res = await runGit(
      ['for-each-ref', '--sort=-creatordate', `--format=%(refname:short)${FIELD_SEP}%(objectname)${FIELD_SEP}%(creatordate:iso-strict)${FIELD_SEP}%(objecttype)`, 'refs/tags'],
      { cwd, allowedRoot, timeoutMs },
    );
    return parseForEachRefLines(res.stdout)
      .slice(0, 120)
      .map((t) => ({ name: t.name, sha: t.sha, taggedAt: t.dateIso }));
  } catch {
    return [];
  }
}

function loadAnalysisMetricsForBusFactor(db: DatabaseSync, scanId: string): Map<string, { complexity: number; fanIn: number }> {
  const map = new Map<string, { complexity: number; fanIn: number }>();
  try {
    const rows = db
      .prepare('SELECT path, complexity, fan_in FROM scan_modules WHERE scan_id = ?')
      .all(scanId) as Array<{ path?: string; complexity?: number; fan_in?: number }>;
    for (const r of rows) {
      map.set(String(r.path ?? ''), {
        complexity: Number(r.complexity ?? 0),
        fanIn: Number(r.fan_in ?? 0),
      });
    }
  } catch {
    // Phase 3 analysis table may be absent on minimal runs.
  }
  return map;
}

function clearExistingGitRows(db: DatabaseSync, scanId: string): void {
  const tables = ['git_repos', 'git_authors', 'git_commits', 'git_file_stats', 'git_branches', 'git_tags', 'git_daily', 'git_hours'];
  for (const tbl of tables) {
    db.prepare(`DELETE FROM ${tbl} WHERE scan_id = ?`).run(scanId);
  }
}

export async function collectGitHistory(options: CollectGitHistoryOptions): Promise<CollectGitHistoryResult> {
  const { db, scanId, repoDir, allowedRoot, onProgress } = options;
  if (!hasGitDirectory(repoDir)) {
    return {
      collected: false,
      isShallow: false,
      commitCount: 0,
      authorCount: 0,
      branchCount: 0,
      tagCount: 0,
      momentum: 'unknown',
      busFactor: 0,
    };
  }

  const timeoutMs = options.timeoutMs ?? readSettingInt(db, 'git_timeout_seconds', 60) * 1000;
  const maxCommits = options.maxCommits ?? readSettingInt(db, 'max_history_commits', 5000);
  const bfThreshold = options.busFactorThresholdPct ?? readSettingInt(db, 'bus_factor_threshold_pct', 80);
  const bfMinCommits = options.busFactorMinCommits ?? readSettingInt(db, 'bus_factor_min_commits', 5);

  onProgress?.(5, 'Checking repository metadata...');
  const [headSha, defaultBranch, isShallow, totalInRevList] = await Promise.all([
    getHeadSha(repoDir, allowedRoot),
    getDefaultBranchName(repoDir, allowedRoot),
    isShallowRepository(repoDir, allowedRoot),
    countCommits(repoDir, allowedRoot),
  ]);

  const mailmap = loadRepoMailmap(repoDir);
  const resolver = new AuthorIdentityResolver(mailmap);
  const rawCommits: ParsedCommit[] = [];

  await streamGitLog({
    cwd: repoDir,
    allowedRoot,
    maxCommits,
    expectedTotalCommits: totalInRevList || maxCommits,
    timeoutMs,
    includeNumstat: true,
    onProgress: (_done, _total, pct) => {
      onProgress?.(Math.min(75, Math.round(10 + pct * 0.65)), `Reading history (${pct}%)...`);
    },
    onCommit: (commit) => {
      resolver.observe({ name: commit.authorName, email: commit.authorEmail });
      rawCommits.push(commit);
    },
  });

  onProgress?.(78, 'Merging author identities and computing statistics...');
  const { identities, rawToAuthorKey } = resolver.resolveAll();
  const primaryTz = detectPrimaryTimezone(rawCommits);

  const commitsWithKeys = rawCommits.map((c) => ({
    ...c,
    authorKey: rawToAuthorKey({ name: c.authorName, email: c.authorEmail }),
  }));

  // File ownership accumulation with cap for huge repos.
  const fileAgg = new Map<string, {
    commits: number;
    additions: number;
    deletions: number;
    lastChangedAt: string;
    authorCommits: Map<string, number>;
  }>();

  for (const c of commitsWithKeys) {
    if (c.isMerge) continue;
    for (const f of c.files) {
      if (!fileAgg.has(f.path)) {
        if (fileAgg.size >= 8_000) continue;
        fileAgg.set(f.path, { commits: 0, additions: 0, deletions: 0, lastChangedAt: c.committedAtUtc, authorCommits: new Map() });
      }
      const stat = fileAgg.get(f.path)!;
      stat.commits += 1;
      stat.additions += f.additions;
      stat.deletions += f.deletions;
      if (c.committedAtUtc > stat.lastChangedAt) stat.lastChangedAt = c.committedAtUtc;
      stat.authorCommits.set(c.authorKey, (stat.authorCommits.get(c.authorKey) ?? 0) + 1);
    }
  }

  const fileStats = [...fileAgg.entries()].map(([path, s]) => {
    let topKey = '';
    let topCount = 0;
    for (const [k, v] of s.authorCommits.entries()) {
      if (v > topCount) { topKey = k; topCount = v; }
    }
    return {
      path,
      commits: s.commits,
      authors: s.authorCommits.size,
      topAuthorKey: topKey,
      topAuthorShare: s.commits > 0 ? Number(((topCount / s.commits) * 100).toFixed(1)) : 0,
      lastChangedAt: s.lastChangedAt,
      churn: s.additions + s.deletions,
      additions: s.additions,
      deletions: s.deletions,
    };
  });

  // Daily and weekday/hour buckets (UTC and primary repo timezone).
  const dailyMap = new Map<string, { commits: number; additions: number; deletions: number }>();
  const hoursUtc = new Map<string, number>();
  const hoursLocal = new Map<string, number>();

  for (const c of commitsWithKeys) {
    const day = c.committedAtUtc.slice(0, 10);
    const dEntry = dailyMap.get(day) ?? { commits: 0, additions: 0, deletions: 0 };
    dEntry.commits += 1;
    dEntry.additions += c.additions;
    dEntry.deletions += c.deletions;
    dailyMap.set(day, dEntry);

    const utcDate = new Date(c.committedAtUtc);
    if (!Number.isNaN(utcDate.getTime())) {
      const uk = `${utcDate.getUTCDay()}:${utcDate.getUTCHours()}`;
      hoursUtc.set(uk, (hoursUtc.get(uk) ?? 0) + 1);
    }
    const localDate = shiftUtcIsoToTimezone(c.committedAtUtc, primaryTz);
    if (!Number.isNaN(localDate.getTime())) {
      const lk = `${localDate.getUTCDay()}:${localDate.getUTCHours()}`;
      hoursLocal.set(lk, (hoursLocal.get(lk) ?? 0) + 1);
    }
  }

  onProgress?.(86, 'Inspecting branches, tags, and repository health...');
  const [branches, tags] = await Promise.all([
    collectBranches(repoDir, allowedRoot, defaultBranch, Math.min(timeoutMs, 20_000)),
    collectTags(repoDir, allowedRoot, Math.min(timeoutMs, 20_000)),
  ]);

  const contributorStats = computeContributorStats(commitsWithKeys, identities);
  const activityStats = computeActivityStats(
    [...dailyMap.entries()].map(([day, d]) => ({ day, commits: d.commits, additions: d.additions, deletions: d.deletions })),
    tags,
  );
  const analysisMap = loadAnalysisMetricsForBusFactor(db, scanId);
  const busFactor = computeBusFactor({
    fileStats,
    contributors: contributorStats,
    analysisMap,
    thresholdPct: bfThreshold,
    minCommits: bfMinCommits,
  });
  const healthChecks = evaluateGitHealth({
    repoDir,
    commits: commitsWithKeys,
    tags,
    lastCommitAt: activityStats.lastCommitAt,
  });

  const firstCommitAt = commitsWithKeys.length > 0
    ? commitsWithKeys.reduce((min, c) => (c.committedAtUtc < min ? c.committedAtUtc : min), commitsWithKeys[0].committedAtUtc)
    : null;
  const lastCommitAt = commitsWithKeys.length > 0
    ? commitsWithKeys.reduce((max, c) => (c.committedAtUtc > max ? c.committedAtUtc : max), commitsWithKeys[0].committedAtUtc)
    : null;

  const summary = {
    primaryTimezone: primaryTz,
    momentum: activityStats.momentum,
    momentumReason: activityStats.momentumReason,
    busFactor: busFactor.projectBusFactor,
    busFactorRisk: busFactor.riskLevel,
    commitsLast90Days: activityStats.commitsLast90Days,
    activeContributors90d: contributorStats.filter((c) => c.activeLast90d && !c.isBot).length,
    totalAdditions: commitsWithKeys.reduce((s, c) => s + c.additions, 0),
    totalDeletions: commitsWithKeys.reduce((s, c) => s + c.deletions, 0),
    avgWeeklyCommits: activityStats.rolling12WeekAvg,
    releaseCadenceDays: activityStats.releaseCadenceDays,
    busFactorSummary: busFactor.summary,
  };

  onProgress?.(94, 'Saving Git insights...');
  const nowIso = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE;');
  try {
    clearExistingGitRows(db, scanId);

    db.prepare(
      `INSERT INTO git_repos (scan_id, head_sha, default_branch, primary_timezone, is_shallow, commit_count, author_count,
         branch_count, tag_count, first_commit_at, last_commit_at, momentum, momentum_reason, bus_factor, health_checks_json, summary_json, collected_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      scanId,
      headSha,
      defaultBranch,
      primaryTz,
      isShallow ? 1 : 0,
      commitsWithKeys.length,
      contributorStats.length,
      branches.length,
      tags.length,
      firstCommitAt,
      lastCommitAt,
      activityStats.momentum,
      activityStats.momentumReason,
      busFactor.projectBusFactor,
      JSON.stringify(healthChecks),
      JSON.stringify(summary),
      nowIso,
    );

    const insAuthor = db.prepare(
      `INSERT INTO git_authors (scan_id, author_key, name, emails_json, commits, additions, deletions, files_touched,
         first_commit_at, last_commit_at, is_bot, active_days, share_pct, streak_days, stats_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const a of contributorStats) {
      insAuthor.run(
        scanId, a.authorKey, a.name, JSON.stringify(a.emails), a.commits, a.additions, a.deletions,
        a.filesTouched, a.firstCommitAt, a.lastCommitAt, a.isBot ? 1 : 0, a.activeDays, a.sharePct,
        a.longestStreakDays, JSON.stringify({
          rank: a.rank,
          lineSharePct: a.lineSharePct,
          activeLast90d: a.activeLast90d,
          sizeDistribution: a.sizeDistribution,
          topFiles: a.topFiles,
          weekdayPattern: a.weekdayPattern,
          hourPattern: a.hourPattern,
        }),
      );
    }

    const insCommit = db.prepare(
      `INSERT INTO git_commits (scan_id, sha, author_key, committed_at, subject, additions, deletions, files_changed, is_merge)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of commitsWithKeys) {
      insCommit.run(scanId, c.sha, c.authorKey, c.committedAtUtc, c.subject, c.additions, c.deletions, c.filesChanged, c.isMerge ? 1 : 0);
    }

    const insFile = db.prepare(
      `INSERT INTO git_file_stats (scan_id, path, commits, authors, top_author_key, top_author_share, last_changed_at, churn, additions, deletions)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const f of fileStats) {
      insFile.run(scanId, f.path, f.commits, f.authors, f.topAuthorKey, f.topAuthorShare, f.lastChangedAt, f.churn, f.additions, f.deletions);
    }

    const insBranch = db.prepare(
      `INSERT INTO git_branches (scan_id, name, sha, is_default, ahead, behind, last_commit_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const b of branches) {
      insBranch.run(scanId, b.name, b.sha, b.isDefault ? 1 : 0, b.ahead, b.behind, b.lastCommitAt);
    }

    const insTag = db.prepare(
      `INSERT INTO git_tags (scan_id, name, sha, tagged_at) VALUES (?, ?, ?, ?)`,
    );
    for (const t of tags) {
      insTag.run(scanId, t.name, t.sha, t.taggedAt);
    }

    const insDaily = db.prepare(
      `INSERT INTO git_daily (scan_id, day, commits, additions, deletions) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const [day, d] of dailyMap.entries()) {
      insDaily.run(scanId, day, d.commits, d.additions, d.deletions);
    }

    const insHour = db.prepare(
      `INSERT INTO git_hours (scan_id, tz_mode, weekday, hour, commits) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const [key, count] of hoursUtc.entries()) {
      const [w, h] = key.split(':').map(Number);
      insHour.run(scanId, 'utc', w, h, count);
    }
    for (const [key, count] of hoursLocal.entries()) {
      const [w, h] = key.split(':').map(Number);
      insHour.run(scanId, 'local', w, h, count);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  onProgress?.(100, 'Git insights collected.');
  return {
    collected: true,
    isShallow,
    commitCount: commitsWithKeys.length,
    authorCount: contributorStats.length,
    branchCount: branches.length,
    tagCount: tags.length,
    momentum: activityStats.momentum,
    busFactor: busFactor.projectBusFactor,
  };
}

