import type { DatabaseSync } from 'node:sqlite';
import { computeScanFileBlastRadius } from '../analysis/impact_adapter.ts';
import { hasGitDirectory, runGit } from './git_runner.ts';
import { FIELD_SEP, parseDiffNumstatOutput } from './log_parser.ts';

const SAFE_REF_RE = /^[A-Za-z0-9._\-/^~]{1,160}$/;

function validateRef(ref: string): string {
  const clean = String(ref || '').trim();
  if (!clean || clean.startsWith('-') || clean.includes('..') || !SAFE_REF_RE.test(clean)) {
    throw new Error(`Invalid Git ref: ${clean}`);
  }
  return clean;
}

export interface BranchCompareFile {
  path: string;
  additions: number;
  deletions: number;
  isBinary: boolean;
  isRename: boolean;
  inCycle: boolean;
  complexity: number;
  secretCount: number;
  riskFlags: string[];
}

export interface BranchCompareResult {
  baseRef: string;
  headRef: string;
  ahead: number;
  behind: number;
  totalAdditions: number;
  totalDeletions: number;
  files: BranchCompareFile[];
  authors: Array<{ name: string; commits: number }>;
  impactedDependents: string[];
  riskyFilesCount: number;
}

export async function compareGitRefs(params: {
  db: DatabaseSync;
  scanId: string;
  repoDir: string;
  allowedRoot?: string;
  baseRef: string;
  headRef: string;
}): Promise<BranchCompareResult> {
  const { db, scanId, repoDir, allowedRoot } = params;
  if (!hasGitDirectory(repoDir)) {
    throw new Error('This scan does not have a local Git repository folder.');
  }

  const baseRef = validateRef(params.baseRef);
  const headRef = validateRef(params.headRef);
  const range = `${baseRef}...${headRef}`;

  const [abRes, diffRes, logRes] = await Promise.all([
    runGit(['rev-list', '--left-right', '--count', range], { cwd: repoDir, allowedRoot, timeoutMs: 20_000 }),
    runGit(['diff', '--numstat', '-M', range], { cwd: repoDir, allowedRoot, timeoutMs: 30_000 }),
    runGit(['log', '--format=%an' + FIELD_SEP + '%H', `${baseRef}..${headRef}`, '-n', '500'], { cwd: repoDir, allowedRoot, timeoutMs: 20_000 }),
  ]);

  const [behindStr, aheadStr] = abRes.stdout.trim().split(/\s+/);
  const behind = Number.parseInt(behindStr ?? '0', 10) || 0;
  const ahead = Number.parseInt(aheadStr ?? '0', 10) || 0;

  const rawFiles = parseDiffNumstatOutput(diffRes.stdout);
  const authorCounts = new Map<string, number>();
  for (const line of logRes.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const name = line.split(FIELD_SEP)[0]?.trim() || 'Unknown';
    authorCounts.set(name, (authorCounts.get(name) ?? 0) + 1);
  }

  // Enrich changed files with Phase 3 graph/complexity/secret signals.
  const moduleMap = new Map<string, { complexity: number; inCycle: boolean }>();
  try {
    const mods = db
      .prepare('SELECT path, complexity, in_cycle FROM scan_modules WHERE scan_id = ?')
      .all(scanId) as Array<{ path?: string; complexity?: number; in_cycle?: number }>;
    for (const m of mods) {
      moduleMap.set(String(m.path ?? ''), { complexity: Number(m.complexity ?? 0), inCycle: Number(m.in_cycle) === 1 });
    }
  } catch {
    // Missing analysis table is fine.
  }

  const secretCountByPath = new Map<string, number>();
  try {
    const secs = db
      .prepare(`SELECT file_path, COUNT(*) AS c FROM scan_secrets WHERE scan_id = ? AND status = 'open' GROUP BY file_path`)
      .all(scanId) as Array<{ file_path?: string; c?: number }>;
    for (const s of secs) {
      secretCountByPath.set(String(s.file_path ?? ''), Number(s.c ?? 0));
    }
  } catch {
    // Missing secret table is fine.
  }

  let totalAdditions = 0;
  let totalDeletions = 0;
  const files: BranchCompareFile[] = rawFiles.slice(0, 400).map((f) => {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
    const mod = moduleMap.get(f.path) ?? { complexity: 0, inCycle: false };
    const secretCount = secretCountByPath.get(f.path) ?? 0;
    const riskFlags: string[] = [];
    if (mod.inCycle) riskFlags.push('In cycle');
    if (mod.complexity >= 15) riskFlags.push(`High complexity (${mod.complexity})`);
    if (secretCount > 0) riskFlags.push(`${secretCount} open secret(s)`);
    return {
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
      isBinary: f.isBinary,
      isRename: f.isRename,
      inCycle: mod.inCycle,
      complexity: mod.complexity,
      secretCount,
      riskFlags,
    };
  });

  // Compute transitive blast radius for the first 25 changed files.
  const impactedSet = new Set<string>();
  const changedSet = new Set(files.map((f) => f.path));
  for (const f of files.slice(0, 25)) {
    try {
      const br = computeScanFileBlastRadius(db, scanId, f.path);
      const list = (br as { impacted?: Array<{ path?: string }> }).impacted ?? [];
      for (const imp of list) {
        if (imp.path && !changedSet.has(imp.path)) impactedSet.add(imp.path);
      }
    } catch {
      // Skip files not present in the static graph.
    }
  }

  return {
    baseRef,
    headRef,
    ahead,
    behind,
    totalAdditions,
    totalDeletions,
    files,
    authors: [...authorCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, commits]) => ({ name, commits })),
    impactedDependents: [...impactedSet].slice(0, 100),
    riskyFilesCount: files.filter((f) => f.riskFlags.length > 0).length,
  };
}

