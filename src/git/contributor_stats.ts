import type { MergedIdentity } from './identity_merge.ts';
import { parseCommitSizeBucket, type ParsedCommit } from './log_parser.ts';

export interface CommitWithAuthorKey extends ParsedCommit {
  authorKey: string;
}

export interface ContributorStatRecord {
  rank: number;
  authorKey: string;
  name: string;
  emails: string[];
  isBot: boolean;
  commits: number;
  sharePct: number;
  additions: number;
  deletions: number;
  lineSharePct: number;
  filesTouched: number;
  firstCommitAt: string | null;
  lastCommitAt: string | null;
  activeDays: number;
  longestStreakDays: number;
  activeLast90d: boolean;
  sizeDistribution: { xs: number; s: number; m: number; l: number; xl: number };
  topFiles: Array<{ path: string; commits: number }>;
  weekdayPattern: number[];
  hourPattern: number[];
}

export function computeLongestStreakDays(sortedDays: string[]): number {
  if (sortedDays.length === 0) return 0;
  let longest = 1;
  let current = 1;
  for (let i = 1; i < sortedDays.length; i += 1) {
    const prevMs = Date.parse(`${sortedDays[i - 1]}T00:00:00Z`);
    const curMs = Date.parse(`${sortedDays[i]}T00:00:00Z`);
    const diffDays = Math.round((curMs - prevMs) / 86_400_000);
    if (diffDays === 1) {
      current += 1;
      if (current > longest) longest = current;
    } else if (diffDays > 1) {
      current = 1;
    }
  }
  return longest;
}

export function computeNewContributorsByMonth(commits: CommitWithAuthorKey[]): Array<{ month: string; newAuthors: number }> {
  const firstMonthByAuthor = new Map<string, string>();
  for (const c of commits) {
    const month = c.committedAtUtc.slice(0, 7);
    const prev = firstMonthByAuthor.get(c.authorKey);
    if (!prev || month < prev) firstMonthByAuthor.set(c.authorKey, month);
  }
  const counts = new Map<string, number>();
  for (const month of firstMonthByAuthor.values()) {
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, newAuthors]) => ({ month, newAuthors }));
}

export function computeContributorStats(
  commits: CommitWithAuthorKey[],
  identities: Map<string, MergedIdentity>,
  nowMs = Date.now(),
): ContributorStatRecord[] {
  const totalCommits = commits.length || 1;
  const totalLines = commits.reduce((s, c) => s + c.additions + c.deletions, 0) || 1;
  const cutoff90dMs = nowMs - 90 * 86_400_000;

  interface Bucket {
    commits: number;
    additions: number;
    deletions: number;
    files: Set<string>;
    fileCounts: Map<string, number>;
    days: Set<string>;
    first: string | null;
    last: string | null;
    sizes: { xs: number; s: number; m: number; l: number; xl: number };
    weekdays: number[];
    hours: number[];
  }

  const buckets = new Map<string, Bucket>();
  const ensureBucket = (key: string): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = {
        commits: 0,
        additions: 0,
        deletions: 0,
        files: new Set(),
        fileCounts: new Map(),
        days: new Set(),
        first: null,
        last: null,
        sizes: { xs: 0, s: 0, m: 0, l: 0, xl: 0 },
        weekdays: new Array(7).fill(0),
        hours: new Array(24).fill(0),
      };
      buckets.set(key, b);
    }
    return b;
  };

  for (const c of commits) {
    const b = ensureBucket(c.authorKey);
    b.commits += 1;
    b.additions += c.additions;
    b.deletions += c.deletions;
    const sizeKey = parseCommitSizeBucket(c.additions + c.deletions);
    b.sizes[sizeKey] += 1;

    if (!b.first || c.committedAtUtc < b.first) b.first = c.committedAtUtc;
    if (!b.last || c.committedAtUtc > b.last) b.last = c.committedAtUtc;

    b.days.add(c.committedAtUtc.slice(0, 10));
    const d = new Date(c.committedAtUtc);
    if (!Number.isNaN(d.getTime())) {
      b.weekdays[d.getUTCDay()] += 1;
      b.hours[d.getUTCHours()] += 1;
    }

    for (const f of c.files) {
      b.files.add(f.path);
      b.fileCounts.set(f.path, (b.fileCounts.get(f.path) ?? 0) + 1);
    }
  }

  const records: ContributorStatRecord[] = [];
  for (const [authorKey, b] of buckets.entries()) {
    const id = identities.get(authorKey);
    const sortedDays = [...b.days].sort((a, bDay) => a.localeCompare(bDay));
    const topFiles = [...b.fileCounts.entries()]
      .sort((a, bFile) => bFile[1] - a[1])
      .slice(0, 10)
      .map(([path, count]) => ({ path, commits: count }));
    const lastMs = b.last ? Date.parse(b.last) : 0;

    records.push({
      rank: 0,
      authorKey,
      name: id?.displayName ?? 'Unknown',
      emails: id?.emails ?? [],
      isBot: id?.isBot ?? false,
      commits: b.commits,
      sharePct: Number(((b.commits / totalCommits) * 100).toFixed(1)),
      additions: b.additions,
      deletions: b.deletions,
      lineSharePct: Number((((b.additions + b.deletions) / totalLines) * 100).toFixed(1)),
      filesTouched: b.files.size,
      firstCommitAt: b.first,
      lastCommitAt: b.last,
      activeDays: b.days.size,
      longestStreakDays: computeLongestStreakDays(sortedDays),
      activeLast90d: lastMs >= cutoff90dMs,
      sizeDistribution: b.sizes,
      topFiles,
      weekdayPattern: b.weekdays,
      hourPattern: b.hours,
    });
  }

  records.sort((a, b) => b.commits - a.commits || (b.additions + b.deletions) - (a.additions + a.deletions) || a.name.localeCompare(b.name));

  // Competition ranking with ties handled (1, 2, 2, 4).
  for (let i = 0; i < records.length; i += 1) {
    if (i > 0 && records[i].commits === records[i - 1].commits) {
      records[i].rank = records[i - 1].rank;
    } else {
      records[i].rank = i + 1;
    }
  }

  return records;
}

