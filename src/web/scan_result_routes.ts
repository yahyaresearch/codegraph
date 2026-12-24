import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { enumRule, parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';

export interface ScanResultRouteDeps {
  db: DatabaseSync;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  requestId: string;
}

function sanitizeCsvCell(value: unknown): string {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function sendCsv(res: ServerResponse, filename: string, headers: string[], rows: Array<Array<unknown>>): void {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  const body = `\uFEFF${lines.join('\r\n')}`;
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function handleScanResultRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: ScanResultRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/scans/')) return false;

  const secretPatchMatch = /^\/api\/scans\/([^/]+)\/secrets\/(\d+)$/.exec(pathname);
  if (secretPatchMatch && (method === 'PATCH' || method === 'PUT')) {
    const active = requirePermission(deps.session, 'scans');
    const scanId = decodeURIComponent(secretPatchMatch[1]);
    const secretId = Number(secretPatchMatch[2]);
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      status: enumRule(['open', 'ignored', 'resolved'] as const),
      note: stringRule({ required: false, max: 300, defaultValue: '' }),
      allowlist: stringRule({ required: false, max: 10, defaultValue: '' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid secret status.', requestId: deps.requestId });
      return true;
    }

    const row = deps.db
      .prepare('SELECT id, fingerprint FROM scan_secrets WHERE id = ? AND scan_id = ?')
      .get(secretId, scanId) as { id?: number; fingerprint?: string } | undefined;
    if (!row?.id) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Secret finding not found.', requestId: deps.requestId });
      return true;
    }

    deps.db
      .prepare(`UPDATE scan_secrets SET status = ?, note = ?, updated_at = ? WHERE id = ?`)
      .run(parsed.value.status, parsed.value.note, new Date().toISOString(), secretId);

    if (parsed.value.allowlist === 'true' && parsed.value.status === 'ignored' && row.fingerprint) {
      deps.db
        .prepare(`INSERT OR IGNORE INTO secret_allowlist (fingerprint, reason, added_by) VALUES (?, ?, ?)`)
        .run(row.fingerprint, parsed.value.note || 'Ignored from secrets view', active.user.id);
    }

    deps.sendJson(res, 200, { ok: true, id: secretId, status: parsed.value.status, note: parsed.value.note });
    return true;
  }

  const scanMatch = /^\/api\/scans\/([^/]+)(?:\/(summary|files|comments|secrets|risks))?$/.exec(pathname);
  if (!scanMatch || method !== 'GET') return false;

  requirePermission(deps.session, 'findings');
  const scanId = decodeURIComponent(scanMatch[1]);
  const section = scanMatch[2] ?? 'summary';
  const format = (parsedUrl.searchParams.get('format') ?? 'json').toLowerCase();
  const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 200);

  if (section === 'summary') {
    const row = deps.db
      .prepare(
        `SELECT s.*, src.kind AS source_kind, src.origin AS source_origin, src.branch
         FROM scans s JOIN sources src ON src.id = s.source_id WHERE s.id = ?`,
      )
      .get(scanId) as Record<string, unknown> | undefined;
    if (!row) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Scan not found.', requestId: deps.requestId });
      return true;
    }
    let summary = {};
    let languages = {};
    try { summary = JSON.parse(String(row.summary_json ?? '{}')); } catch { summary = {}; }
    try { languages = JSON.parse(String(row.languages_json ?? '{}')); } catch { languages = {}; }

    deps.sendJson(res, 200, {
      scan: {
        id: String(row.id),
        title: String(row.title ?? ''),
        status: String(row.status),
        sourceKind: String(row.source_kind),
        sourceOrigin: String(row.source_origin),
        branch: String(row.branch ?? ''),
        filesTotal: Number(row.files_total ?? 0),
        filesScanned: Number(row.files_scanned ?? 0),
        bytesTotal: Number(row.bytes_total ?? 0),
        totalLines: Number(row.total_lines ?? 0),
        commentLines: Number(row.comment_lines ?? 0),
        createdAt: String(row.created_at),
        finishedAt: row.finished_at ? String(row.finished_at) : null,
      },
      languages,
      summary,
    });
    return true;
  }

  if (section === 'files') {
    const lang = parsedUrl.searchParams.get('language')?.trim() ?? '';
    const kind = parsedUrl.searchParams.get('kind')?.trim() ?? '';
    const q = parsedUrl.searchParams.get('q')?.trim() ?? '';
    const where: string[] = ['scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (lang) { where.push('language = ?'); args.push(lang); }
    if (kind) { where.push('kind = ?'); args.push(kind); }
    if (q) { where.push('path LIKE ?'); args.push(`%${q}%`); }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = Number((deps.db.prepare(`SELECT COUNT(*) AS c FROM scan_files ${whereSql}`).get(...args) as { c?: number })?.c ?? 0);
    const rows = deps.db
      .prepare(`SELECT path, language, kind, size, lines, blank_lines, comment_lines FROM scan_files ${whereSql} ORDER BY lines DESC LIMIT ? OFFSET ?`)
      .all(...args, format === 'csv' ? 5000 : limit, format === 'csv' ? 0 : offset) as Array<Record<string, unknown>>;

    if (format === 'csv') {
      sendCsv(res, `files-${scanId}.csv`, ['Path', 'Language', 'Kind', 'Size Bytes', 'Lines', 'Blank', 'Comments'], rows.map((r) => [r.path, r.language, r.kind, r.size, r.lines, r.blank_lines, r.comment_lines]));
      return true;
    }
    deps.sendJson(res, 200, { items: rows, total, limit, offset });
    return true;
  }

  if (section === 'comments') {
    const tag = parsedUrl.searchParams.get('tag')?.trim() ?? '';
    const kind = parsedUrl.searchParams.get('kind')?.trim() ?? '';
    const lang = parsedUrl.searchParams.get('language')?.trim() ?? '';
    const q = parsedUrl.searchParams.get('q')?.trim() ?? '';
    const file = parsedUrl.searchParams.get('file')?.trim() ?? '';
    const where: string[] = ['scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (tag) { where.push('tag = ?'); args.push(tag); }
    if (kind) { where.push('kind = ?'); args.push(kind); }
    if (lang) { where.push('language = ?'); args.push(lang); }
    if (file) { where.push('file_path LIKE ?'); args.push(`%${file}%`); }
    if (q) { where.push('text LIKE ?'); args.push(`%${q}%`); }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = Number((deps.db.prepare(`SELECT COUNT(*) AS c FROM scan_comments ${whereSql}`).get(...args) as { c?: number })?.c ?? 0);
    const rows = deps.db
      .prepare(`SELECT id, file_path, language, line_start, line_end, kind, tag, priority, text, author_hint FROM scan_comments ${whereSql} ORDER BY file_path ASC, line_start ASC LIMIT ? OFFSET ?`)
      .all(...args, format === 'csv' ? 5000 : limit, format === 'csv' ? 0 : offset) as Array<Record<string, unknown>>;

    const tagCountsRaw = deps.db
      .prepare(`SELECT tag, COUNT(*) AS c FROM scan_comments WHERE scan_id = ? AND tag != 'none' GROUP BY tag`)
      .all(scanId) as Array<{ tag: string; c: number }>;
    const tagCounts: Record<string, number> = {};
    for (const t of tagCountsRaw) tagCounts[t.tag] = Number(t.c);

    if (format === 'csv') {
      sendCsv(res, `comments-${scanId}.csv`, ['File', 'Line', 'Language', 'Kind', 'Tag', 'Priority', 'Author', 'Text'], rows.map((r) => [r.file_path, r.line_start, r.language, r.kind, r.tag, r.priority, r.author_hint, r.text]));
      return true;
    }
    deps.sendJson(res, 200, { items: rows, total, tagCounts, limit, offset });
    return true;
  }

  if (section === 'secrets') {
    const severity = parsedUrl.searchParams.get('severity')?.trim() ?? '';
    const status = parsedUrl.searchParams.get('status')?.trim() ?? '';
    const rule = parsedUrl.searchParams.get('rule')?.trim() ?? '';
    const where: string[] = ['scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (severity) { where.push('severity = ?'); args.push(severity); }
    if (status) { where.push('status = ?'); args.push(status); }
    if (rule) { where.push('rule_id = ?'); args.push(rule); }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = Number((deps.db.prepare(`SELECT COUNT(*) AS c FROM scan_secrets ${whereSql}`).get(...args) as { c?: number })?.c ?? 0);
    const rows = deps.db
      .prepare(`SELECT id, file_path, line, rule_id, rule_name, severity, masked_value, fingerprint, entropy, remediation, status, note FROM scan_secrets ${whereSql} ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, file_path ASC LIMIT ? OFFSET ?`)
      .all(...args, format === 'csv' ? 5000 : limit, format === 'csv' ? 0 : offset) as Array<Record<string, unknown>>;

    if (format === 'csv') {
      sendCsv(res, `secrets-${scanId}.csv`, ['File', 'Line', 'Severity', 'Rule', 'Masked Value', 'Status', 'Note'], rows.map((r) => [r.file_path, r.line, r.severity, r.rule_name, r.masked_value, r.status, r.note]));
      return true;
    }
    deps.sendJson(res, 200, { items: rows, total, limit, offset });
    return true;
  }

  if (section === 'risks') {
    const severity = parsedUrl.searchParams.get('severity')?.trim() ?? '';
    const category = parsedUrl.searchParams.get('category')?.trim() ?? '';
    const rule = parsedUrl.searchParams.get('rule')?.trim() ?? '';
    const where: string[] = ['scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (severity) { where.push('severity = ?'); args.push(severity); }
    if (category) { where.push('category = ?'); args.push(category); }
    if (rule) { where.push('rule_id = ?'); args.push(rule); }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = Number((deps.db.prepare(`SELECT COUNT(*) AS c FROM scan_risks ${whereSql}`).get(...args) as { c?: number })?.c ?? 0);
    const rows = deps.db
      .prepare(`SELECT id, file_path, line, language, rule_id, severity, category, message, fix_hint, snippet FROM scan_risks ${whereSql} ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, file_path ASC LIMIT ? OFFSET ?`)
      .all(...args, format === 'csv' ? 5000 : limit, format === 'csv' ? 0 : offset) as Array<Record<string, unknown>>;

    const catRaw = deps.db
      .prepare(`SELECT category, COUNT(*) AS c FROM scan_risks WHERE scan_id = ? GROUP BY category`)
      .all(scanId) as Array<{ category: string; c: number }>;
    const byCategory: Record<string, number> = {};
    for (const c of catRaw) byCategory[c.category] = Number(c.c);

    if (format === 'csv') {
      sendCsv(res, `risks-${scanId}.csv`, ['File', 'Line', 'Language', 'Severity', 'Category', 'Rule', 'Message', 'Fix Hint'], rows.map((r) => [r.file_path, r.line, r.language, r.severity, r.category, r.rule_id, r.message, r.fix_hint]));
      return true;
    }
    deps.sendJson(res, 200, { items: rows, total, byCategory, limit, offset });
    return true;
  }

  return false;
}

