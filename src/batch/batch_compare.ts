import type { DatabaseSync } from 'node:sqlite';

export interface BatchScanSnapshot {
  scanId: string;
  title: string;
  sizeBytes: number;
  files: number;
  lines: number;
  topLanguage: string;
  healthScore: number;
  grade: string;
  cycles: number;
  deadCodePct: number;
  duplicatePct: number;
  secretsCritical: number;
  secretsHigh: number;
  secretsTotal: number;
  risksHigh: number;
  risksTotal: number;
  todoCount: number;
  commentDensityPct: number;
  contributors: number;
  busFactor: number;
  momentum: string;
  commitsLast90Days: number;
  license: string;
  testRatio: number;
  rankScore: number;
  rank: number;
}

export interface ComparisonMetricRow {
  key: string;
  label: string;
  direction: 'higher-better' | 'lower-better' | 'neutral';
  unit: string;
  values: Array<string | number>;
  bestIndices: number[];
  worstIndices: number[];
}

export interface BatchCompareResult {
  scans: BatchScanSnapshot[];
  rows: ComparisonMetricRow[];
  rankingFormula: string;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  try {
    return JSON.parse(String(raw ?? '')) as T;
  } catch {
    return fallback;
  }
}

export function loadBatchScanSnapshot(db: DatabaseSync, scanId: string): BatchScanSnapshot | null {
  const scan = db.prepare('SELECT id, title, bytes_total, files_scanned, total_lines, summary_json, languages_json FROM scans WHERE id = ?').get(scanId) as Record<string, unknown> | undefined;
  if (!scan) return null;

  const summary = safeJson<Record<string, unknown>>(scan.summary_json, {});
  const langs = safeJson<Record<string, { lines?: number }>>(scan.languages_json, {});
  const topLangEntry = Object.entries(langs).sort((a, b) => Number(b[1]?.lines ?? 0) - Number(a[1]?.lines ?? 0))[0];

  const healthRow = db.prepare(`SELECT score, grade FROM scan_health WHERE scan_id = ? AND scope = 'project' LIMIT 1`).get(scanId) as { score?: number; grade?: string } | undefined;
  const cycleCount = Number((db.prepare('SELECT COUNT(*) AS c FROM scan_cycles WHERE scan_id = ?').get(scanId) as { c?: number })?.c ?? 0);
  const deadCount = Number((db.prepare('SELECT COUNT(*) AS c FROM scan_dead_code WHERE scan_id = ?').get(scanId) as { c?: number })?.c ?? 0);
  const dupRows = db.prepare('SELECT group_id, line_start, line_end FROM scan_duplicates WHERE scan_id = ?').all(scanId) as Array<{ group_id?: string; line_start?: number; line_end?: number }>;

  const totalLines = Number(scan.total_lines ?? 0);
  const totalFiles = Number(scan.files_scanned ?? 0);
  const deadCodePct = totalFiles > 0 ? Number(Math.min(100, (deadCount / totalFiles) * 100).toFixed(1)) : 0;

  let dupLines = 0;
  const byGroup = new Map<string, number[]>();
  for (const d of dupRows) {
    const gid = String(d.group_id ?? '');
    const span = Math.max(0, Number(d.line_end ?? 0) - Number(d.line_start ?? 0) + 1);
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid)!.push(span);
  }
  for (const spans of byGroup.values()) {
    if (spans.length > 1) dupLines += spans.slice(1).reduce((s, n) => s + n, 0);
  }
  const duplicatePct = totalLines > 0 ? Number(Math.min(100, (dupLines / totalLines) * 100).toFixed(1)) : 0;

  const secretsBySev = (summary.secretsBySeverity ?? {}) as Record<string, number>;
  const secretsCritical = Number(secretsBySev.critical ?? 0);
  const secretsHigh = Number(secretsBySev.high ?? 0);
  const secretsTotal = Object.values(secretsBySev).reduce((s, n) => s + Number(n ?? 0), 0);

  const riskHighRow = db.prepare(`SELECT COUNT(*) AS c FROM scan_risks WHERE scan_id = ? AND severity IN ('critical', 'high')`).get(scanId) as { c?: number };
  const riskTotalRow = db.prepare('SELECT COUNT(*) AS c FROM scan_risks WHERE scan_id = ?').get(scanId) as { c?: number };
  const todoRow = db.prepare(`SELECT COUNT(*) AS c FROM scan_comments WHERE scan_id = ? AND tag != 'none'`).get(scanId) as { c?: number };

  const gitRow = db.prepare('SELECT author_count, bus_factor, momentum, summary_json FROM git_repos WHERE scan_id = ?').get(scanId) as Record<string, unknown> | undefined;
  const gitSummary = safeJson<Record<string, unknown>>(gitRow?.summary_json, {});

  const healthScore = Number(healthRow?.score ?? 0);
  const busFactor = Number(gitRow?.bus_factor ?? 0);
  const testRatio = Number(summary.testToSourceRatio ?? 0);

  const rankScore = Number(
    Math.max(
      0,
      Math.min(
        100,
        healthScore * 0.6
          + Math.min(100, testRatio * 100) * 0.12
          + Math.min(100, busFactor * 25) * 0.1
          + Math.max(0, 100 - duplicatePct * 3) * 0.08
          + Math.max(0, 100 - secretsCritical * 30 - secretsHigh * 15 - cycleCount * 8) * 0.1,
      ),
    ).toFixed(1),
  );

  return {
    scanId,
    title: String(scan.title ?? scanId),
    sizeBytes: Number(scan.bytes_total ?? 0),
    files: totalFiles,
    lines: totalLines,
    topLanguage: topLangEntry ? topLangEntry[0] : '-',
    healthScore,
    grade: String(healthRow?.grade ?? '-'),
    cycles: cycleCount,
    deadCodePct,
    duplicatePct,
    secretsCritical,
    secretsHigh,
    secretsTotal,
    risksHigh: Number(riskHighRow?.c ?? 0),
    risksTotal: Number(riskTotalRow?.c ?? 0),
    todoCount: Number(todoRow?.c ?? 0),
    commentDensityPct: Number(summary.commentDensityPct ?? 0),
    contributors: Number(gitRow?.author_count ?? 0),
    busFactor,
    momentum: String(gitRow?.momentum ?? 'N/A'),
    commitsLast90Days: Number(gitSummary.commitsLast90Days ?? 0),
    license: String(summary.licenseDetected ?? 'None'),
    testRatio,
    rankScore,
    rank: 0,
  };
}

function markBestWorst(values: Array<string | number>, direction: ComparisonMetricRow['direction']): { best: number[]; worst: number[] } {
  if (direction === 'neutral' || values.length < 2) return { best: [], worst: [] };
  const nums = values.map((v) => (typeof v === 'number' ? v : Number.NaN));
  const validNums = nums.filter((n) => Number.isFinite(n));
  if (validNums.length < 2) return { best: [], worst: [] };
  const max = Math.max(...validNums);
  const min = Math.min(...validNums);
  if (max === min) return { best: [], worst: [] };
  const bestVal = direction === 'higher-better' ? max : min;
  const worstVal = direction === 'higher-better' ? min : max;
  const best: number[] = [];
  const worst: number[] = [];
  nums.forEach((n, idx) => {
    if (n === bestVal) best.push(idx);
    if (n === worstVal) worst.push(idx);
  });
  return { best, worst };
}

export function buildBatchCompareMatrix(db: DatabaseSync, scanIds: string[]): BatchCompareResult {
  const uniqueIds = [...new Set(scanIds.filter(Boolean))].slice(0, 10);
  const scans = uniqueIds
    .map((id) => loadBatchScanSnapshot(db, id))
    .filter((s): s is BatchScanSnapshot => s !== null);

  // Assign overall rank by rankScore desc.
  const sorted = [...scans].sort((a, b) => b.rankScore - a.rankScore || b.healthScore - a.healthScore);
  const rankMap = new Map<string, number>();
  sorted.forEach((s, i) => {
    rankMap.set(s.scanId, i > 0 && s.rankScore === sorted[i - 1].rankScore ? rankMap.get(sorted[i - 1].scanId)! : i + 1);
  });
  for (const s of scans) s.rank = rankMap.get(s.scanId) ?? 0;

  const specs: Array<{ key: keyof BatchScanSnapshot; label: string; direction: ComparisonMetricRow['direction']; unit: string }> = [
    { key: 'rank', label: 'Overall Rank', direction: 'lower-better', unit: '#' },
    { key: 'rankScore', label: 'Composite Score', direction: 'higher-better', unit: '/100' },
    { key: 'healthScore', label: 'Health Score', direction: 'higher-better', unit: '/100' },
    { key: 'grade', label: 'Health Grade', direction: 'neutral', unit: '' },
    { key: 'files', label: 'Files', direction: 'neutral', unit: '' },
    { key: 'lines', label: 'Lines of Code', direction: 'neutral', unit: '' },
    { key: 'topLanguage', label: 'Primary Language', direction: 'neutral', unit: '' },
    { key: 'cycles', label: 'Dependency Cycles', direction: 'lower-better', unit: '' },
    { key: 'deadCodePct', label: 'Dead Code %', direction: 'lower-better', unit: '%' },
    { key: 'duplicatePct', label: 'Duplicate Code %', direction: 'lower-better', unit: '%' },
    { key: 'secretsCritical', label: 'Secrets (Critical)', direction: 'lower-better', unit: '' },
    { key: 'secretsTotal', label: 'Secrets (Total)', direction: 'lower-better', unit: '' },
    { key: 'risksHigh', label: 'Risks (High/Critical)', direction: 'lower-better', unit: '' },
    { key: 'risksTotal', label: 'Risks (Total)', direction: 'lower-better', unit: '' },
    { key: 'todoCount', label: 'TODO / FIXME Tags', direction: 'lower-better', unit: '' },
    { key: 'commentDensityPct', label: 'Comment Density', direction: 'higher-better', unit: '%' },
    { key: 'testRatio', label: 'Test / Source Ratio', direction: 'higher-better', unit: '' },
    { key: 'contributors', label: 'Contributors', direction: 'higher-better', unit: '' },
    { key: 'busFactor', label: 'Bus Factor', direction: 'higher-better', unit: '' },
    { key: 'momentum', label: 'Momentum', direction: 'neutral', unit: '' },
    { key: 'commitsLast90Days', label: 'Commits (Last 90d)', direction: 'higher-better', unit: '' },
    { key: 'license', label: 'License', direction: 'neutral', unit: '' },
  ];

  const rows: ComparisonMetricRow[] = specs.map((spec) => {
    const values = scans.map((s) => s[spec.key] as string | number);
    const { best, worst } = markBestWorst(values, spec.direction);
    return {
      key: spec.key,
      label: spec.label,
      direction: spec.direction,
      unit: spec.unit,
      values,
      bestIndices: best,
      worstIndices: worst,
    };
  });

  return {
    scans,
    rows,
    rankingFormula: '60% Health Score + 12% Test Coverage Ratio + 10% Bus Factor + 8% Low Duplication + 10% Security & Cycle Cleanliness.',
  };
}

export function buildBatchMatrixCsv(result: BatchCompareResult): string {
  const esc = (v: unknown): string => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (s.includes(',') || s.includes('"') || s.includes('\n')) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const header = ['Metric', ...result.scans.map((s) => s.title)].map(esc).join(',');
  const lines = result.rows.map((r) => [r.label, ...r.values.map((v) => `${v}${r.unit && typeof v === 'number' ? r.unit : ''}`)].map(esc).join(','));
  return `\uFEFF${header}\n${lines.join('\n')}\n`;
}

