import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface HotspotEntry {
  path: string;
  loc: number;
  complexity: number;
  churnCommits: number;
  hotspotScore: number;
}

export function collectGitChurnCounts(repoDir: string, maxCommits = 200): Map<string, number> {
  const counts = new Map<string, number>();
  if (!existsSync(join(repoDir, '.git'))) return counts;

  try {
    const output = execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', 'log', `--max-count=${Math.max(10, maxCommits)}`, '--name-only', '--pretty=format:'],
      { cwd: repoDir, encoding: 'utf8', timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    );
    for (const raw of output.split(/\r?\n/)) {
      const file = raw.trim().replace(/\\/g, '/');
      if (!file) continue;
      counts.set(file, (counts.get(file) ?? 0) + 1);
    }
  } catch {
    // Non-fatal: shallow clones or missing git default churn factor to 1.
  }
  return counts;
}

export function computeHotspots(
  modules: Array<{ path: string; loc: number; complexity: number; isTest?: boolean }>,
  churnMap: Map<string, number>,
): HotspotEntry[] {
  return modules
    .filter((m) => !m.isTest)
    .map((m) => {
      const churn = churnMap.get(m.path) ?? 0;
      const factor = churn > 0 ? Math.min(20, churn) : 1;
      const hotspotScore = Number(((m.complexity * Math.max(1, m.loc) * factor) / 100).toFixed(2));
      return { path: m.path, loc: m.loc, complexity: m.complexity, churnCommits: churn, hotspotScore };
    })
    .sort((a, b) => b.hotspotScore - a.hotspotScore);
}

