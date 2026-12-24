import type { DatabaseSync } from 'node:sqlite';
import { buildZipArchive } from './zip_writer.ts';

function sanitizeCsvCell(value: unknown): string {
  let s = String(value ?? '');
  // Guard against spreadsheet formula injection (CSV CWE-1236).
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function rowsToCsv(headers: string[], rows: Array<Array<unknown>>, includeBom = true): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  const body = [headerLine, ...dataLines].join('\n') + '\n';
  return includeBom ? `\uFEFF${body}` : body;
}

export function exportScanCsvBundleZip(db: DatabaseSync, scanId: string, options: { maskSecrets?: boolean; includeBom?: boolean } = {}): Buffer {
  const bom = options.includeBom !== false;
  const maskSecrets = options.maskSecrets !== false;

  const files = db.prepare('SELECT path, language, kind, size, lines, comment_lines FROM scan_files WHERE scan_id = ? ORDER BY path ASC').all(scanId) as Array<Record<string, unknown>>;
  const comments = db.prepare('SELECT file_path, line_start, kind, tag, priority, text FROM scan_comments WHERE scan_id = ? ORDER BY file_path ASC, line_start ASC').all(scanId) as Array<Record<string, unknown>>;
  const secrets = db.prepare('SELECT file_path, line, rule_id, rule_name, severity, masked_value, status FROM scan_secrets WHERE scan_id = ? ORDER BY severity ASC, file_path ASC').all(scanId) as Array<Record<string, unknown>>;
  const risks = db.prepare('SELECT file_path, line, severity, category, rule_id, message FROM scan_risks WHERE scan_id = ? ORDER BY severity ASC, file_path ASC').all(scanId) as Array<Record<string, unknown>>;
  const actions = db.prepare('SELECT rank, bucket, kind, title, reason, effort, impact, status FROM scan_actions WHERE scan_id = ? ORDER BY rank ASC').all(scanId) as Array<Record<string, unknown>>;
  const deps = db.prepare('SELECT ecosystem, manifest, name, version_spec, dev, pinned FROM scan_dependencies WHERE scan_id = ? ORDER BY ecosystem ASC, name ASC').all(scanId) as Array<Record<string, unknown>>;
  const dead = db.prepare('SELECT path, symbol, kind, line, confidence, reason FROM scan_dead_code WHERE scan_id = ? ORDER BY path ASC').all(scanId) as Array<Record<string, unknown>>;
  const authors = db.prepare('SELECT name, commits, share_pct, additions, deletions, active_days, is_bot, first_commit_at, last_commit_at FROM git_authors WHERE scan_id = ? ORDER BY commits DESC').all(scanId) as Array<Record<string, unknown>>;

  const entries = [
    {
      name: 'files.csv',
      data: rowsToCsv(['Path', 'Language', 'Kind', 'Bytes', 'Lines', 'Comment Lines'], files.map((r) => [r.path, r.language, r.kind, r.size, r.lines, r.comment_lines]), bom),
    },
    {
      name: 'comments_todos.csv',
      data: rowsToCsv(['File', 'Line', 'Kind', 'Tag', 'Priority', 'Text'], comments.map((r) => [r.file_path, r.line_start, r.kind, r.tag, r.priority, r.text]), bom),
    },
    {
      name: 'risks.csv',
      data: rowsToCsv(['File', 'Line', 'Severity', 'Category', 'Rule', 'Message'], risks.map((r) => [r.file_path, r.line, r.severity, r.category, r.rule_id, r.message]), bom),
    },
    {
      name: 'fix_first_actions.csv',
      data: rowsToCsv(['Rank', 'Bucket', 'Kind', 'Title', 'Reason', 'Effort', 'Impact', 'Status'], actions.map((r) => [r.rank, r.bucket, r.kind, r.title, r.reason, r.effort, r.impact, r.status]), bom),
    },
    {
      name: 'dependencies.csv',
      data: rowsToCsv(['Ecosystem', 'Manifest', 'Package', 'Version', 'Dev', 'Pinned'], deps.map((r) => [r.ecosystem, r.manifest, r.name, r.version_spec, Number(r.dev) === 1 ? 'yes' : 'no', Number(r.pinned) === 1 ? 'yes' : 'no']), bom),
    },
    {
      name: 'dead_code.csv',
      data: rowsToCsv(['Path', 'Symbol', 'Kind', 'Line', 'Confidence', 'Reason'], dead.map((r) => [r.path, r.symbol, r.kind, r.line, r.confidence, r.reason]), bom),
    },
  ];

  if (maskSecrets) {
    entries.push({
      name: 'secrets_masked.csv',
      data: rowsToCsv(['File', 'Line', 'Rule', 'Name', 'Severity', 'Masked Value', 'Status'], secrets.map((r) => [r.file_path, r.line, r.rule_id, r.rule_name, r.severity, r.masked_value, r.status]), bom),
    });
  }

  if (authors.length > 0) {
    entries.push({
      name: 'git_contributors.csv',
      data: rowsToCsv(['Name', 'Commits', 'Share %', 'Additions', 'Deletions', 'Active Days', 'Bot', 'First Commit', 'Last Commit'], authors.map((r) => [r.name, r.commits, r.share_pct, r.additions, r.deletions, r.active_days, Number(r.is_bot) === 1 ? 'yes' : 'no', r.first_commit_at, r.last_commit_at]), bom),
    });
  }

  return buildZipArchive(entries);
}

