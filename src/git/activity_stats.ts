export interface DailyCommitPoint {
  day: string;
  commits: number;
  additions: number;
  deletions: number;
}

export interface PeriodSeriesPoint {
  period: string;
  commits: number;
  additions: number;
  deletions: number;
}

export interface QuietPeriod {
  startDay: string;
  endDay: string;
  days: number;
}

export type MomentumState = 'growing' | 'steady' | 'slowing' | 'stalled' | 'unknown';

export interface ActivityStatsResult {
  weeklySeries: PeriodSeriesPoint[];
  monthlySeries: PeriodSeriesPoint[];
  rolling12WeekAvg: number;
  busiestDay: DailyCommitPoint | null;
  quietPeriods: QuietPeriod[];
  longestQuietDays: number;
  commitsLast90Days: number;
  commitsPrev90Days: number;
  momentum: MomentumState;
  momentumReason: string;
  releaseCadenceDays: number | null;
  firstCommitAt: string | null;
  lastCommitAt: string | null;
}

function isoWeekKey(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day.slice(0, 7);
  const utcDay = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - utcDay);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function groupDailyIntoSeries(daily: DailyCommitPoint[], mode: 'week' | 'month'): PeriodSeriesPoint[] {
  const map = new Map<string, PeriodSeriesPoint>();
  for (const pt of daily) {
    const key = mode === 'week' ? isoWeekKey(pt.day) : pt.day.slice(0, 7);
    const existing = map.get(key) ?? { period: key, commits: 0, additions: 0, deletions: 0 };
    existing.commits += pt.commits;
    existing.additions += pt.additions;
    existing.deletions += pt.deletions;
    map.set(key, existing);
  }
  return [...map.values()].sort((a, b) => a.period.localeCompare(b.period));
}

export function findQuietPeriods(sortedDays: DailyCommitPoint[], minGapDays = 14): QuietPeriod[] {
  if (sortedDays.length < 2) return [];
  const gaps: QuietPeriod[] = [];
  for (let i = 1; i < sortedDays.length; i += 1) {
    const prev = sortedDays[i - 1].day;
    const cur = sortedDays[i].day;
    const diff = Math.round((Date.parse(`${cur}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`)) / 86_400_000);
    if (diff >= minGapDays) {
      gaps.push({ startDay: prev, endDay: cur, days: diff });
    }
  }
  return gaps.sort((a, b) => b.days - a.days).slice(0, 12);
}

export function computeReleaseCadenceDays(tags: Array<{ taggedAt: string }>): number | null {
  const timestamps = tags
    .map((t) => Date.parse(t.taggedAt))
    .filter((ms) => !Number.isNaN(ms))
    .sort((a, b) => a - b);
  if (timestamps.length < 2) return null;
  let totalGapDays = 0;
  let intervals = 0;
  for (let i = 1; i < timestamps.length; i += 1) {
    const gap = (timestamps[i] - timestamps[i - 1]) / 86_400_000;
    if (gap > 0) {
      totalGapDays += gap;
      intervals += 1;
    }
  }
  if (intervals === 0) return null;
  return Number((totalGapDays / intervals).toFixed(1));
}

export function evaluateMomentum(params: {
  commitsLast90Days: number;
  commitsPrev90Days: number;
  daysSinceLastCommit: number;
}): { momentum: MomentumState; reason: string } {
  const { commitsLast90Days, commitsPrev90Days, daysSinceLastCommit } = params;
  if (daysSinceLastCommit > 180 || (commitsLast90Days === 0 && daysSinceLastCommit > 90)) {
    return {
      momentum: 'stalled',
      reason: `No commits recorded in the last ${Math.round(daysSinceLastCommit)} days.`,
    };
  }
  if (commitsLast90Days === 0) {
    return {
      momentum: 'slowing',
      reason: `No commits in the last 90 days (last commit was ${Math.round(daysSinceLastCommit)} days ago).`,
    };
  }
  if (commitsPrev90Days === 0) {
    return {
      momentum: 'growing',
      reason: `${commitsLast90Days} commits in the last 90 days with no activity in the prior 90 days.`,
    };
  }
  const ratio = commitsLast90Days / commitsPrev90Days;
  if (ratio >= 1.2) {
    return {
      momentum: 'growing',
      reason: `Up ${Math.round((ratio - 1) * 100)}% (${commitsLast90Days} commits in last 90d vs ${commitsPrev90Days} in prior 90d).`,
    };
  }
  if (ratio <= 0.75) {
    return {
      momentum: 'slowing',
      reason: `Down ${Math.round((1 - ratio) * 100)}% (${commitsLast90Days} commits in last 90d vs ${commitsPrev90Days} in prior 90d).`,
    };
  }
  return {
    momentum: 'steady',
    reason: `Consistent pace (${commitsLast90Days} commits in last 90d vs ${commitsPrev90Days} in prior 90d).`,
  };
}

export function computeActivityStats(
  dailyInput: DailyCommitPoint[],
  tags: Array<{ taggedAt: string }>,
  nowMs = Date.now(),
): ActivityStatsResult {
  const sorted = [...dailyInput].sort((a, b) => a.day.localeCompare(b.day));
  if (sorted.length === 0) {
    return {
      weeklySeries: [],
      monthlySeries: [],
      rolling12WeekAvg: 0,
      busiestDay: null,
      quietPeriods: [],
      longestQuietDays: 0,
      commitsLast90Days: 0,
      commitsPrev90Days: 0,
      momentum: 'unknown',
      momentumReason: 'No commit dates available.',
      releaseCadenceDays: computeReleaseCadenceDays(tags),
      firstCommitAt: null,
      lastCommitAt: null,
    };
  }

  const weeklySeries = groupDailyIntoSeries(sorted, 'week');
  const monthlySeries = groupDailyIntoSeries(sorted, 'month');
  const last12Weeks = weeklySeries.slice(-12);
  const rolling12WeekAvg = last12Weeks.length > 0
    ? Number((last12Weeks.reduce((s, w) => s + w.commits, 0) / last12Weeks.length).toFixed(1))
    : 0;

  let busiestDay = sorted[0];
  for (const d of sorted) {
    if (d.commits > busiestDay.commits) busiestDay = d;
  }

  const quietPeriods = findQuietPeriods(sorted, 14);
  const longestQuietDays = quietPeriods.length > 0 ? quietPeriods[0].days : 0;

  const cutoff90 = nowMs - 90 * 86_400_000;
  const cutoff180 = nowMs - 180 * 86_400_000;
  let commitsLast90Days = 0;
  let commitsPrev90Days = 0;
  for (const d of sorted) {
    const ms = Date.parse(`${d.day}T00:00:00Z`);
    if (ms >= cutoff90) commitsLast90Days += d.commits;
    else if (ms >= cutoff180) commitsPrev90Days += d.commits;
  }

  const lastCommitAt = sorted[sorted.length - 1].day;
  const firstCommitAt = sorted[0].day;
  const daysSinceLastCommit = Math.max(0, (nowMs - Date.parse(`${lastCommitAt}T00:00:00Z`)) / 86_400_000);
  const momentumEval = evaluateMomentum({ commitsLast90Days, commitsPrev90Days, daysSinceLastCommit });

  return {
    weeklySeries,
    monthlySeries,
    rolling12WeekAvg,
    busiestDay,
    quietPeriods,
    longestQuietDays,
    commitsLast90Days,
    commitsPrev90Days,
    momentum: momentumEval.momentum,
    momentumReason: momentumEval.reason,
    releaseCadenceDays: computeReleaseCadenceDays(tags),
    firstCommitAt,
    lastCommitAt,
  };
}

