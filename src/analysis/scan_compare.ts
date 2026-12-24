import type { DatabaseSync } from 'node:sqlite';

export interface ScanCompareResult {
  baseScanId: string;
  headScanId: string;
  gradeBefore: string;
  gradeAfter: string;
  scoreBefore: number;
  scoreAfter: number;
  scoreDelta: number;
  filesAdded: string[];
  filesRemoved: string[];
  newSecrets: number;
  fixedSecrets: number;
  newRisks: number;
  fixedRisks: number;
  cycleDelta: number;
  trendSentence: string;
}

function getScanHealth(db: DatabaseSync, scanId: string): { score: number; grade: string } {
  const row = db
    .prepare(`SELECT score, grade FROM scan_health WHERE scan_id = ? AND scope = 'project' LIMIT 1`)
    .get(scanId) as { score?: number; grade?: string } | undefined;
  return { score: Number(row?.score ?? 0), grade: String(row?.grade ?? '-') };
}

function getStringSet(db: DatabaseSync, sql: string, scanId: string): Set<string> {
  const rows = db.prepare(sql).all(scanId) as Array<Record<string, unknown>>;
  return new Set(rows.map((r) => String(Object.values(r)[0] ?? '')));
}

export function compareTwoScans(db: DatabaseSync, baseScanId: string, headScanId: string): ScanCompareResult {
  const baseHealth = getScanHealth(db, baseScanId);
  const headHealth = getScanHealth(db, headScanId);
  const scoreDelta = Number((headHealth.score - baseHealth.score).toFixed(1));

  const baseFiles = getStringSet(db, 'SELECT path FROM scan_files WHERE scan_id = ?', baseScanId);
  const headFiles = getStringSet(db, 'SELECT path FROM scan_files WHERE scan_id = ?', headScanId);
  const filesAdded = [...headFiles].filter((p) => !baseFiles.has(p)).sort();
  const filesRemoved = [...baseFiles].filter((p) => !headFiles.has(p)).sort();

  const baseSecrets = getStringSet(db, `SELECT fingerprint FROM scan_secrets WHERE scan_id = ? AND status = 'open'`, baseScanId);
  const headSecrets = getStringSet(db, `SELECT fingerprint FROM scan_secrets WHERE scan_id = ? AND status = 'open'`, headScanId);
  const newSecrets = [...headSecrets].filter((fp) => !baseSecrets.has(fp)).length;
  const fixedSecrets = [...baseSecrets].filter((fp) => !headSecrets.has(fp)).length;

  const baseRisks = getStringSet(db, `SELECT rule_id || ':' || file_path || ':' || line FROM scan_risks WHERE scan_id = ?`, baseScanId);
  const headRisks = getStringSet(db, `SELECT rule_id || ':' || file_path || ':' || line FROM scan_risks WHERE scan_id = ?`, headScanId);
  const newRisks = [...headRisks].filter((k) => !baseRisks.has(k)).length;
  const fixedRisks = [...baseRisks].filter((k) => !headRisks.has(k)).length;

  const baseCycles = Number((db.prepare('SELECT COUNT(*) AS c FROM scan_cycles WHERE scan_id = ?').get(baseScanId) as { c?: number })?.c ?? 0);
  const headCycles = Number((db.prepare('SELECT COUNT(*) AS c FROM scan_cycles WHERE scan_id = ?').get(headScanId) as { c?: number })?.c ?? 0);
  const cycleDelta = headCycles - baseCycles;

  let trendSentence = 'Overall code health stayed steady between these scans.';
  if (scoreDelta >= 3) trendSentence = `Code health improved by +${scoreDelta} points (${baseHealth.grade} -> ${headHealth.grade}).`;
  else if (scoreDelta <= -3) trendSentence = `Code health declined by ${scoreDelta} points (${baseHealth.grade} -> ${headHealth.grade}).`;

  const result: ScanCompareResult = {
    baseScanId,
    headScanId,
    gradeBefore: baseHealth.grade,
    gradeAfter: headHealth.grade,
    scoreBefore: baseHealth.score,
    scoreAfter: headHealth.score,
    scoreDelta,
    filesAdded: filesAdded.slice(0, 100),
    filesRemoved: filesRemoved.slice(0, 100),
    newSecrets,
    fixedSecrets,
    newRisks,
    fixedRisks,
    cycleDelta,
    trendSentence,
  };

  db.prepare(
    `INSERT INTO scan_compare (base_scan, head_scan, summary_json)
     VALUES (?, ?, ?)
     ON CONFLICT(base_scan, head_scan) DO UPDATE SET summary_json = excluded.summary_json, created_at = datetime('now')`,
  ).run(baseScanId, headScanId, JSON.stringify(result));

  return result;
}

