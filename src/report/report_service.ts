import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { buildBadgeSvgForScan } from './badge_service.ts';
import { exportScanCsvBundleZip } from './csv_export.ts';
import { buildSingleFileHtmlReport } from './html_report.ts';
import { buildMarkdownReport } from './markdown_report.ts';
import { MinimalPdfWriter } from './pdf_writer.ts';
import { buildSarifFromScan } from './sarif_bridge.ts';

export type ReportFormat =
  | 'pdf'
  | 'pdf-executive'
  | 'pdf-receipt'
  | 'html'
  | 'csv-zip'
  | 'sarif'
  | 'markdown'
  | 'badge-grade'
  | 'badge-health'
  | 'badge-secrets';

export interface GenerateReportInput {
  scanId: string;
  format: ReportFormat;
  orgName?: string;
  maskSecrets?: boolean;
  sections?: string[];
  createdBy?: string | null;
}

export interface StoredReportRecord {
  id: string;
  scanId: string;
  kind: string;
  format: string;
  filename: string;
  mimeType: string;
  size: number;
  createdBy: string | null;
  createdAt: string;
  path: string;
}

function slugify(input: string): string {
  return String(input || 'scan')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'scan';
}

function buildPdfForScan(db: DatabaseSync, scanId: string, variant: 'pdf' | 'pdf-executive' | 'pdf-receipt', orgName: string, maskSecrets: boolean): Buffer {
  const scan = db.prepare('SELECT title, total_lines, files_scanned, languages_json FROM scans WHERE id = ?').get(scanId) as Record<string, unknown> | undefined;
  const health = db.prepare(`SELECT score, grade, factors_json FROM scan_health WHERE scan_id = ? AND scope = 'project'`).get(scanId) as Record<string, unknown> | undefined;
  const actions = db.prepare('SELECT rank, title, effort, impact, reason FROM scan_actions WHERE scan_id = ? ORDER BY rank ASC LIMIT 25').all(scanId) as Array<Record<string, unknown>>;
  const secrets = db.prepare(`SELECT file_path, line, rule_name, severity, masked_value FROM scan_secrets WHERE scan_id = ? AND status = 'open' LIMIT 40`).all(scanId) as Array<Record<string, unknown>>;
  const cycles = db.prepare('SELECT COUNT(*) AS c FROM scan_cycles WHERE scan_id = ?').get(scanId) as { c?: number };
  const risks = db.prepare('SELECT COUNT(*) AS c FROM scan_risks WHERE scan_id = ?').get(scanId) as { c?: number };
  const git = db.prepare('SELECT commit_count, author_count, bus_factor, momentum FROM git_repos WHERE scan_id = ?').get(scanId) as Record<string, unknown> | undefined;

  const isReceipt = variant === 'pdf-receipt';
  const isExec = variant === 'pdf-executive';
  const writer = new MinimalPdfWriter({
    isReceipt,
    title: isReceipt ? 'CodeGraph Summary' : isExec ? 'Executive Audit Summary' : 'CodeGraph Full Audit Report',
    orgName,
  });

  writer.heading(String(scan?.title ?? scanId), isReceipt ? 10 : 16);
  writer.gradeChip(String(health?.grade ?? '-'), Number(health?.score ?? 0));

  if (isReceipt) {
    writer.paragraph(`Files: ${String(scan?.files_scanned ?? 0)} | Lines: ${String(scan?.total_lines ?? 0)}`);
    writer.paragraph(`Cycles: ${String(cycles?.c ?? 0)} | Risks: ${String(risks?.c ?? 0)}`);
    if (maskSecrets) writer.paragraph(`Open Secrets: ${secrets.length}`);
    if (git) writer.paragraph(`Commits: ${String(git.commit_count)} | Bus Factor: ${String(git.bus_factor)}`);
    writer.heading('Top 5 Actions', 9);
    for (const a of actions.slice(0, 5)) {
      writer.paragraph(`${String(a.rank)}. ${String(a.title)} [${String(a.effort)}/P${String(a.impact)}]`);
    }
    writer.spacer(6);
    writer.paragraph('Generated locally. Stars/forks/PRs unavailable offline.', { size: 6.5, color: '#64748b' });
    return writer.toBuffer();
  }

  writer.kpiRow([
    { label: 'Files', value: String(scan?.files_scanned ?? 0) },
    { label: 'Lines', value: String(scan?.total_lines ?? 0) },
    { label: 'Cycles', value: String(cycles?.c ?? 0) },
    { label: 'Risks', value: String(risks?.c ?? 0) },
    { label: 'Secrets', value: maskSecrets ? String(secrets.length) : 'Hidden' },
  ]);

  let langs: Record<string, { lines?: number }> = {};
  try { langs = JSON.parse(String(scan?.languages_json ?? '{}')); } catch { langs = {}; }
  const langBars = Object.entries(langs)
    .map(([label, v]) => ({ label, value: Number(v?.lines ?? 0) }))
    .sort((a, b) => b.value - a.value);
  if (langBars.length > 0) {
    writer.heading('Languages by Lines', 12);
    writer.barChart(langBars, 8);
  }

  writer.heading('Fix First Actions', 12);
  writer.table(
    [
      { label: '#', width: 28 },
      { label: 'Action', width: 210 },
      { label: 'Effort', width: 52 },
      { label: 'Impact', width: 45 },
      { label: 'Reason', width: 176 },
    ],
    actions.slice(0, isExec ? 5 : 25).map((a) => [String(a.rank), String(a.title), String(a.effort), `P${String(a.impact)}`, String(a.reason)]),
  );

  if (!isExec && maskSecrets && secrets.length > 0) {
    writer.heading('Open Secrets (Masked)', 12);
    writer.table(
      [
        { label: 'File', width: 195 },
        { label: 'Line', width: 40 },
        { label: 'Rule', width: 115 },
        { label: 'Severity', width: 58 },
        { label: 'Masked', width: 103 },
      ],
      secrets.map((s) => [String(s.file_path), String(s.line), String(s.rule_name), String(s.severity), String(s.masked_value)]),
    );
  }

  if (git) {
    writer.heading('Local Git Summary', 12);
    writer.paragraph(`Commits: ${String(git.commit_count)}  |  Contributors: ${String(git.author_count)}  |  Bus Factor: ${String(git.bus_factor)}  |  Momentum: ${String(git.momentum)}`);
    writer.paragraph('Stars, forks, issues and pull requests are not available offline.', { size: 8, color: '#64748b' });
  }

  return writer.toBuffer();
}

export class ReportService {
  private readonly db: DatabaseSync;
  private readonly reportsDir: string;

  constructor(db: DatabaseSync, reportsDir: string) {
    this.db = db;
    this.reportsDir = reportsDir;
    mkdirSync(reportsDir, { recursive: true });
  }

  private getOrgName(override?: string): string {
    if (override !== undefined && override.trim()) return override.trim();
    try {
      const row = this.db.prepare(`SELECT value FROM report_settings WHERE key = 'organization_name'`).get() as { value?: string } | undefined;
      return String(row?.value ?? '');
    } catch {
      return '';
    }
  }

  generate(input: GenerateReportInput): StoredReportRecord {
    const scan = this.db.prepare('SELECT id, title FROM scans WHERE id = ?').get(input.scanId) as { id?: string; title?: string } | undefined;
    if (!scan) throw new Error('Scan not found.');

    const id = `rpt_${randomUUID().slice(0, 12)}`;
    const orgName = this.getOrgName(input.orgName);
    const maskSecrets = input.maskSecrets !== false;
    const dateStamp = new Date().toISOString().slice(0, 10);
    const base = `${slugify(scan.title ?? input.scanId)}-${dateStamp}`;

    let buf: Buffer;
    let ext = 'bin';
    let mimeType = 'application/octet-stream';

    switch (input.format) {
      case 'pdf':
      case 'pdf-executive':
      case 'pdf-receipt':
        buf = buildPdfForScan(this.db, input.scanId, input.format, orgName, maskSecrets);
        ext = 'pdf';
        mimeType = 'application/pdf';
        break;
      case 'html':
        buf = Buffer.from(buildSingleFileHtmlReport(this.db, input.scanId, { orgName, maskSecrets, sections: input.sections }), 'utf8');
        ext = 'html';
        mimeType = 'text/html; charset=utf-8';
        break;
      case 'csv-zip':
        buf = exportScanCsvBundleZip(this.db, input.scanId, { maskSecrets, includeBom: true });
        ext = 'zip';
        mimeType = 'application/zip';
        break;
      case 'sarif':
        buf = Buffer.from(JSON.stringify(buildSarifFromScan(this.db, input.scanId, { includeSecrets: maskSecrets }), null, 2), 'utf8');
        ext = 'sarif.json';
        mimeType = 'application/sarif+json; charset=utf-8';
        break;
      case 'markdown':
        buf = Buffer.from(buildMarkdownReport(this.db, input.scanId, { orgName, includeSecrets: maskSecrets }), 'utf8');
        ext = 'md';
        mimeType = 'text/markdown; charset=utf-8';
        break;
      case 'badge-grade':
      case 'badge-health':
      case 'badge-secrets': {
        const badgeKind = input.format === 'badge-secrets' ? 'secrets' : input.format === 'badge-health' ? 'health' : 'grade';
        buf = Buffer.from(buildBadgeSvgForScan(this.db, input.scanId, badgeKind), 'utf8');
        ext = 'svg';
        mimeType = 'image/svg+xml; charset=utf-8';
        break;
      }
      default:
        throw new Error(`Unsupported report format: ${String(input.format)}`);
    }

    const filename = `${base}-${input.format}.${ext}`;
    const filePath = join(this.reportsDir, `${id}-${filename}`);
    writeFileSync(filePath, buf);
    const createdAt = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO reports (id, scan_id, kind, format, filename, mime_type, size, options_json, created_by, created_at, path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.scanId,
        input.format,
        input.format,
        filename,
        mimeType,
        buf.length,
        JSON.stringify({ orgName, maskSecrets, sections: input.sections ?? [] }),
        input.createdBy ?? null,
        createdAt,
        filePath,
      );

    return {
      id,
      scanId: input.scanId,
      kind: input.format,
      format: input.format,
      filename,
      mimeType,
      size: buf.length,
      createdBy: input.createdBy ?? null,
      createdAt,
      path: filePath,
    };
  }

  list(scanId?: string): StoredReportRecord[] {
    const rows = scanId
      ? (this.db.prepare('SELECT * FROM reports WHERE scan_id = ? ORDER BY created_at DESC LIMIT 200').all(scanId) as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM reports ORDER BY created_at DESC LIMIT 200').all() as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      scanId: String(r.scan_id),
      kind: String(r.kind),
      format: String(r.format),
      filename: String(r.filename),
      mimeType: String(r.mime_type),
      size: Number(r.size),
      createdBy: r.created_by ? String(r.created_by) : null,
      createdAt: String(r.created_at),
      path: String(r.path),
    }));
  }

  readFile(reportId: string): { record: StoredReportRecord; content: Buffer } | null {
    const r = this.db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as Record<string, unknown> | undefined;
    if (!r) return null;
    const filePath = String(r.path);
    if (!existsSync(filePath)) return null;
    return {
      record: {
        id: String(r.id),
        scanId: String(r.scan_id),
        kind: String(r.kind),
        format: String(r.format),
        filename: String(r.filename),
        mimeType: String(r.mime_type),
        size: Number(r.size),
        createdBy: r.created_by ? String(r.created_by) : null,
        createdAt: String(r.created_at),
        path: filePath,
      },
      content: readFileSync(filePath),
    };
  }

  delete(reportId: string): boolean {
    const r = this.db.prepare('SELECT path FROM reports WHERE id = ?').get(reportId) as { path?: string } | undefined;
    if (!r) return false;
    if (r.path && existsSync(r.path)) {
      rmSync(r.path, { force: true });
    }
    this.db.prepare('DELETE FROM reports WHERE id = ?').run(reportId);
    return true;
  }
}

