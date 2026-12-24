import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { ReportFormat, ReportService } from '../report/report_service.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { booleanRule, enumRule, stringRule, validateObject } from '../validation/validator.ts';

export interface ReportRouteDeps {
  db: DatabaseSync;
  reports: ReportService;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  requestId: string;
}

const VALID_FORMATS = [
  'pdf',
  'pdf-executive',
  'pdf-receipt',
  'html',
  'csv-zip',
  'sarif',
  'markdown',
  'badge-grade',
  'badge-health',
  'badge-secrets',
] as const;

export async function handleReportRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: ReportRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/reports')) return false;

  if (method === 'GET' && pathname === '/api/reports/options') {
    requirePermission(deps.session, 'findings');
    const rows = deps.db.prepare('SELECT key, value FROM report_settings').all() as Array<{ key: string; value: string }>;
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;
    deps.sendJson(res, 200, { formats: VALID_FORMATS, settings });
    return true;
  }

  if (method === 'PUT' && pathname === '/api/reports/options') {
    requirePermission(deps.session, 'settings');
    const body = await deps.readJsonBody(req);
    const allowedKeys = [
      'organization_name',
      'git_timeout_seconds',
      'max_history_commits',
      'bus_factor_threshold_pct',
      'bus_factor_min_commits',
      'report_retention_days',
      'mask_secrets_default',
    ];
    const nowIso = new Date().toISOString();
    const stmt = deps.db.prepare(
      `INSERT INTO report_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    for (const key of allowedKeys) {
      if (body[key] !== undefined) {
        stmt.run(key, String(body[key]).slice(0, 200), nowIso);
      }
    }
    deps.sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'GET' && pathname === '/api/reports') {
    requirePermission(deps.session, 'findings');
    const scanId = parsedUrl.searchParams.get('scanId') || undefined;
    deps.sendJson(res, 200, { items: deps.reports.list(scanId) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/reports') {
    requirePermission(deps.session, 'findings');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      scanId: stringRule({ min: 1, max: 120 }),
      format: enumRule(VALID_FORMATS),
      orgName: stringRule({ required: false, max: 120, defaultValue: '' }),
      maskSecrets: booleanRule({ required: false, defaultValue: true }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid input.', requestId: deps.requestId });
      return true;
    }
    const sections = Array.isArray(body.sections) ? body.sections.map((s) => String(s)) : undefined;
    try {
      const created = deps.reports.generate({
        scanId: parsed.value.scanId,
        format: parsed.value.format as ReportFormat,
        orgName: parsed.value.orgName,
        maskSecrets: parsed.value.maskSecrets,
        sections,
        createdBy: deps.session?.user.id ?? null,
      });
      deps.sendJson(res, 201, { report: created });
    } catch (err) {
      deps.sendJson(res, 400, { code: 'REPORT_ERROR', message: err instanceof Error ? err.message : String(err), requestId: deps.requestId });
    }
    return true;
  }

  const dlMatch = /^\/api\/reports\/([^/]+)\/(download|preview)$/.exec(pathname);
  if (dlMatch && method === 'GET') {
    requirePermission(deps.session, 'findings');
    const id = decodeURIComponent(dlMatch[1]);
    const mode = dlMatch[2];
    const file = deps.reports.readFile(id);
    if (!file) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Report file not found.', requestId: deps.requestId });
      return true;
    }
    const disp = mode === 'preview' ? 'inline' : `attachment; filename="${file.record.filename.replace(/"/g, '')}"`;
    res.writeHead(200, {
      'Content-Type': file.record.mimeType,
      'Content-Disposition': disp,
      'Content-Length': String(file.content.length),
      ...(mode === 'preview' ? { 'X-Frame-Options': 'SAMEORIGIN' } : {}),
    });
    res.end(file.content);
    return true;
  }

  const regenMatch = /^\/api\/reports\/([^/]+)\/regenerate$/.exec(pathname);
  if (regenMatch && method === 'POST') {
    requirePermission(deps.session, 'findings');
    const id = decodeURIComponent(regenMatch[1]);
    const existing = deps.db.prepare('SELECT scan_id, format, options_json FROM reports WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Report not found.', requestId: deps.requestId });
      return true;
    }
    let opts: { orgName?: string; maskSecrets?: boolean; sections?: string[] } = {};
    try { opts = JSON.parse(String(existing.options_json ?? '{}')); } catch { opts = {}; }
    const created = deps.reports.generate({
      scanId: String(existing.scan_id),
      format: String(existing.format) as ReportFormat,
      orgName: opts.orgName,
      maskSecrets: opts.maskSecrets,
      sections: opts.sections,
      createdBy: deps.session?.user.id ?? null,
    });
    deps.sendJson(res, 201, { report: created });
    return true;
  }

  const delMatch = /^\/api\/reports\/([^/]+)$/.exec(pathname);
  if (delMatch && method === 'DELETE') {
    requirePermission(deps.session, 'scans');
    const id = decodeURIComponent(delMatch[1]);
    const ok = deps.reports.delete(id);
    if (!ok) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Report not found.', requestId: deps.requestId });
      return true;
    }
    deps.sendJson(res, 200, { ok: true, id });
    return true;
  }

  return false;
}

