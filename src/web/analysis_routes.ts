import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join, normalize, resolve, sep } from 'node:path';
import { computeScanFileBlastRadius } from '../analysis/impact_adapter.ts';
import { compareTwoScans } from '../analysis/scan_compare.ts';
import { isBinaryBuffer } from '../intake/ignore_rules.ts';
import type { WorkspaceManager } from '../intake/workspace_manager.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { enumRule, parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';

export interface AnalysisRouteDeps {
  db: DatabaseSync;
  workspaces: WorkspaceManager;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  requestId: string;
}

function getScanRootDir(db: DatabaseSync, workspaces: WorkspaceManager, scanId: string): string | null {
  const row = db
    .prepare(
      `SELECT src.kind, src.origin FROM scans s JOIN sources src ON src.id = s.source_id WHERE s.id = ?`,
    )
    .get(scanId) as { kind?: string; origin?: string } | undefined;
  if (!row) return null;
  if (row.kind === 'folder' && row.origin && existsSync(row.origin)) return row.origin;
  const repoDir = join(workspaces.getWorkspacePath(scanId), 'repo');
  return existsSync(repoDir) ? repoDir : null;
}

export async function handleAnalysisRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: AnalysisRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/analysis/')) return false;

  if (method === 'GET' && pathname === '/api/analysis/compare') {
    requirePermission(deps.session, 'findings');
    const base = parsedUrl.searchParams.get('base')?.trim() ?? '';
    const head = parsedUrl.searchParams.get('head')?.trim() ?? '';
    if (!base || !head) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'Query params base and head are required.', requestId: deps.requestId });
      return true;
    }
    deps.sendJson(res, 200, compareTwoScans(deps.db, base, head));
    return true;
  }

  const actionPatchMatch = /^\/api\/analysis\/([^/]+)\/actions\/(\d+)$/.exec(pathname);
  if (actionPatchMatch && (method === 'PATCH' || method === 'PUT')) {
    requirePermission(deps.session, 'scans');
    const scanId = decodeURIComponent(actionPatchMatch[1]);
    const actionId = Number(actionPatchMatch[2]);
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      status: enumRule(['open', 'done', 'skipped'] as const),
      note: stringRule({ required: false, max: 300, defaultValue: '' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid status.', requestId: deps.requestId });
      return true;
    }
    deps.db
      .prepare(`UPDATE scan_actions SET status = ?, note = ?, updated_at = ? WHERE id = ? AND scan_id = ?`)
      .run(parsed.value.status, parsed.value.note, new Date().toISOString(), actionId, scanId);
    deps.sendJson(res, 200, { ok: true, id: actionId, status: parsed.value.status });
    return true;
  }

  const match = /^\/api\/analysis\/([^/]+)\/(graph|cycles|dead-code|duplicates|dependencies|health|actions|hotspots|blast-radius|file-tree|file-content)$/.exec(pathname);
  if (!match || method !== 'GET') return false;

  requirePermission(deps.session, 'findings');
  const scanId = decodeURIComponent(match[1]);
  const section = match[2];
  const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 100, 500);

  if (section === 'graph') {
    const cyclesOnly = parsedUrl.searchParams.get('cyclesOnly') === '1';
    const hideTests = parsedUrl.searchParams.get('hideTests') === '1';
    const lang = parsedUrl.searchParams.get('language')?.trim() ?? '';
    const where = ['scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (cyclesOnly) where.push('in_cycle = 1');
    if (hideTests) where.push('is_test = 0');
    if (lang) { where.push('language = ?'); args.push(lang); }

    const modules = deps.db
      .prepare(
        `SELECT m.path, m.language, m.loc, m.complexity, m.fan_in, m.fan_out, m.instability,
                m.layer_depth, m.in_cycle, m.is_entry, m.is_test, m.hotspot_score,
                h.score AS health_score, h.grade AS health_grade
         FROM scan_modules m
         LEFT JOIN scan_health h ON h.scan_id = m.scan_id AND h.scope = 'file' AND h.path = m.path
         WHERE ${where.map((w) => w.replace(/\b(scan_id|in_cycle|is_test|language)\b/g, 'm.$1')).join(' AND ')}
         LIMIT 1500`,
      )
      .all(...args) as Array<Record<string, unknown>>;

    const pathSet = new Set(modules.map((m) => String(m.path)));
    const allEdges = deps.db
      .prepare('SELECT from_path, to_path, kind, weight FROM scan_edges WHERE scan_id = ? LIMIT 4000')
      .all(scanId) as Array<Record<string, unknown>>;
    const edges = allEdges.filter((e) => pathSet.has(String(e.from_path)) && pathSet.has(String(e.to_path)));

    deps.sendJson(res, 200, { modules, edges });
    return true;
  }

  if (section === 'cycles') {
    const rows = deps.db.prepare('SELECT * FROM scan_cycles WHERE scan_id = ? ORDER BY size DESC').all(scanId) as Array<Record<string, unknown>>;
    deps.sendJson(res, 200, {
      items: rows.map((r) => ({
        cycleId: String(r.cycle_id),
        size: Number(r.size),
        severity: String(r.severity),
        paths: JSON.parse(String(r.paths_json ?? '[]')),
        suggestedBreak: JSON.parse(String(r.suggested_break_json ?? '{}')),
      })),
    });
    return true;
  }

  if (section === 'dead-code') {
    const kind = parsedUrl.searchParams.get('kind')?.trim() ?? '';
    const conf = parsedUrl.searchParams.get('confidence')?.trim() ?? '';
    const where = ['scan_id = ?'];
    const args: Array<string | number> = [scanId];
    if (kind) { where.push('kind = ?'); args.push(kind); }
    if (conf) { where.push('confidence = ?'); args.push(conf); }
    const total = Number((deps.db.prepare(`SELECT COUNT(*) AS c FROM scan_dead_code WHERE ${where.join(' AND ')}`).get(...args) as { c?: number })?.c ?? 0);
    const items = deps.db
      .prepare(`SELECT path, symbol, kind, line, confidence, reason FROM scan_dead_code WHERE ${where.join(' AND ')} ORDER BY CASE confidence WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, path ASC LIMIT ? OFFSET ?`)
      .all(...args, limit, offset);
    deps.sendJson(res, 200, { items, total, limit, offset });
    return true;
  }

  if (section === 'duplicates') {
    const rows = deps.db
      .prepare('SELECT group_id, path, line_start, line_end, token_count, similarity FROM scan_duplicates WHERE scan_id = ? ORDER BY group_id ASC, path ASC')
      .all(scanId) as Array<Record<string, unknown>>;
    const groups = new Map<string, Array<Record<string, unknown>>>();
    for (const r of rows) {
      const gid = String(r.group_id);
      if (!groups.has(gid)) groups.set(gid, []);
      groups.get(gid)!.push(r);
    }
    deps.sendJson(res, 200, {
      groups: [...groups.entries()].map(([groupId, occurrences]) => ({ groupId, occurrences })),
    });
    return true;
  }

  if (section === 'dependencies') {
    const ecosystem = parsedUrl.searchParams.get('ecosystem')?.trim() ?? '';
    const where = ecosystem ? 'WHERE scan_id = ? AND ecosystem = ?' : 'WHERE scan_id = ?';
    const args = ecosystem ? [scanId, ecosystem] : [scanId];
    const items = deps.db
      .prepare(`SELECT manifest, ecosystem, name, version_spec, dev, pinned, pin_kind, license_hint, flags_json FROM scan_dependencies ${where} ORDER BY ecosystem ASC, name ASC`)
      .all(...args) as Array<Record<string, unknown>>;
    deps.sendJson(res, 200, {
      items: items.map((r) => ({
        ...r,
        dev: Number(r.dev) === 1,
        pinned: Number(r.pinned) === 1,
        flags: JSON.parse(String(r.flags_json ?? '[]')),
      })),
    });
    return true;
  }

  if (section === 'health') {
    const projectRow = deps.db
      .prepare(`SELECT score, grade, factors_json FROM scan_health WHERE scan_id = ? AND scope = 'project' LIMIT 1`)
      .get(scanId) as Record<string, unknown> | undefined;
    const fileRows = deps.db
      .prepare(
        `SELECT h.path, h.score, h.grade, m.loc, m.complexity, m.language, m.in_cycle
         FROM scan_health h
         LEFT JOIN scan_modules m ON m.scan_id = h.scan_id AND m.path = h.path
         WHERE h.scan_id = ? AND h.scope = 'file'
         ORDER BY h.score ASC LIMIT 200`,
      )
      .all(scanId);
    const history = deps.db
      .prepare(
        `SELECT s.id, s.title, s.created_at, h.score, h.grade
         FROM scans s JOIN scan_health h ON h.scan_id = s.id AND h.scope = 'project'
         ORDER BY s.created_at ASC LIMIT 30`,
      )
      .all();

    deps.sendJson(res, 200, {
      project: projectRow
        ? { score: Number(projectRow.score), grade: String(projectRow.grade), factors: JSON.parse(String(projectRow.factors_json ?? '[]')) }
        : null,
      files: fileRows,
      history,
    });
    return true;
  }

  if (section === 'actions') {
    const rows = deps.db
      .prepare('SELECT id, rank, kind, bucket, title, reason, effort, impact, score, targets_json, status, note FROM scan_actions WHERE scan_id = ? ORDER BY rank ASC')
      .all(scanId) as Array<Record<string, unknown>>;
    deps.sendJson(res, 200, {
      items: rows.map((r) => ({ ...r, targets: JSON.parse(String(r.targets_json ?? '[]')) })),
    });
    return true;
  }

  if (section === 'hotspots') {
    const items = deps.db
      .prepare('SELECT path, language, loc, complexity, churn_commits, hotspot_score FROM scan_modules WHERE scan_id = ? ORDER BY hotspot_score DESC LIMIT 50')
      .all(scanId);
    deps.sendJson(res, 200, { items });
    return true;
  }

  if (section === 'blast-radius') {
    const target = parsedUrl.searchParams.get('path')?.trim() ?? '';
    if (!target) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'Query parameter path is required.', requestId: deps.requestId });
      return true;
    }
    deps.sendJson(res, 200, computeScanFileBlastRadius(deps.db, scanId, target, false));
    return true;
  }

  if (section === 'file-tree') {
    const rows = deps.db
      .prepare(
        `SELECT f.path, f.language, f.kind, f.size, f.lines, h.score, h.grade, m.complexity,
                (SELECT COUNT(*) FROM scan_secrets s WHERE s.scan_id = f.scan_id AND s.file_path = f.path AND s.status = 'open') AS secret_count,
                (SELECT COUNT(*) FROM scan_risks rk WHERE rk.scan_id = f.scan_id AND rk.file_path = f.path) AS risk_count
         FROM scan_files f
         LEFT JOIN scan_health h ON h.scan_id = f.scan_id AND h.scope = 'file' AND h.path = f.path
         LEFT JOIN scan_modules m ON m.scan_id = f.scan_id AND m.path = f.path
         WHERE f.scan_id = ? AND f.kind != 'binary'
         ORDER BY f.path ASC LIMIT 2000`,
      )
      .all(scanId);
    deps.sendJson(res, 200, { items: rows });
    return true;
  }

  if (section === 'file-content') {
    const relPath = parsedUrl.searchParams.get('path')?.trim() ?? '';
    if (!relPath) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'path parameter is required.', requestId: deps.requestId });
      return true;
    }
    const rootDir = getScanRootDir(deps.db, deps.workspaces, scanId);
    if (!rootDir) {
      deps.sendJson(res, 404, { code: 'WORKSPACE_MISSING', message: 'Source files are no longer available on disk.', requestId: deps.requestId });
      return true;
    }
    const realRoot = realpathSync(resolve(rootDir));
    const candidate = resolve(normalize(join(realRoot, relPath)));
    const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
    if (!candidate.startsWith(prefix) || !existsSync(candidate) || !statSync(candidate).isFile()) {
      deps.sendJson(res, 404, { code: 'FILE_NOT_FOUND', message: 'File not found inside workspace.', requestId: deps.requestId });
      return true;
    }
    const raw = readFileSync(candidate);
    if (isBinaryBuffer(raw)) {
      deps.sendJson(res, 415, { code: 'BINARY_FILE', message: 'Binary files cannot be previewed.', requestId: deps.requestId });
      return true;
    }
    const comments = deps.db.prepare('SELECT line_start, line_end, kind, tag, text FROM scan_comments WHERE scan_id = ? AND file_path = ?').all(scanId, relPath);
    const secrets = deps.db.prepare('SELECT line, severity, rule_name, masked_value, status FROM scan_secrets WHERE scan_id = ? AND file_path = ?').all(scanId, relPath);
    const risks = deps.db.prepare('SELECT line, severity, category, message, fix_hint FROM scan_risks WHERE scan_id = ? AND file_path = ?').all(scanId, relPath);
    const mod = deps.db.prepare('SELECT loc, complexity, fan_in, fan_out, in_cycle FROM scan_modules WHERE scan_id = ? AND path = ?').get(scanId, relPath);
    const health = deps.db.prepare(`SELECT score, grade FROM scan_health WHERE scan_id = ? AND scope = 'file' AND path = ?`).get(scanId, relPath);

    deps.sendJson(res, 200, {
      path: relPath,
      content: raw.slice(0, 512 * 1024).toString('utf8'),
      truncated: raw.length > 512 * 1024,
      module: mod ?? null,
      health: health ?? null,
      annotations: { comments, secrets, risks },
    });
    return true;
  }

  return false;
}

