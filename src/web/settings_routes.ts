import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { AuditService } from '../security/audit_service.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { booleanRule, enumRule, numberRule, parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';
import { getWorkspaceProfile } from './setup_routes.ts';

export interface SettingsRouteDeps {
  db: DatabaseSync;
  audit: AuditService;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  getIp: (req: IncomingMessage) => string;
  requestId: string;
}

const MAX_LOGO_BYTES = 300 * 1024;
const ALLOWED_LOGO_RE = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/;

function validateLogoDataUrl(raw: string): { ok: boolean; mime: string; error?: string } {
  if (!raw) return { ok: true, mime: '' };
  const match = ALLOWED_LOGO_RE.exec(raw.trim());
  if (!match) {
    return { ok: false, mime: '', error: 'Logo must be a base64 PNG or JPG data URL.' };
  }
  const approxBytes = Math.ceil((match[2].length * 3) / 4);
  if (approxBytes > MAX_LOGO_BYTES) {
    return { ok: false, mime: '', error: 'Logo exceeds the 300 KB size limit.' };
  }
  const mime = match[1] === 'png' ? 'image/png' : 'image/jpeg';
  return { ok: true, mime };
}

export function listIgnorePatterns(db: DatabaseSync): Array<{
  id: string;
  pattern: string;
  category: string;
  reason: string;
  enabled: boolean;
  isDefault: boolean;
}> {
  const rows = db
    .prepare(
      `SELECT id, pattern, category, reason, enabled, is_default
       FROM ignore_rules ORDER BY is_default DESC, pattern ASC`,
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    pattern: String(r.pattern),
    category: String(r.category ?? 'directory'),
    reason: String(r.reason ?? ''),
    enabled: Number(r.enabled) === 1,
    isDefault: Number(r.is_default) === 1,
  }));
}

export async function handleSettingsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: SettingsRouteDeps,
): Promise<boolean> {
  if (
    !pathname.startsWith('/api/settings') &&
    !pathname.startsWith('/api/audit') &&
    !pathname.startsWith('/api/notifications')
  ) {
    return false;
  }

  if (pathname === '/api/settings' && method === 'GET') {
    requirePermission(deps.session, 'home');
    deps.sendJson(res, 200, {
      workspace: getWorkspaceProfile(deps.db),
      ignoreRules: listIgnorePatterns(deps.db),
    });
    return true;
  }

  if (pathname === '/api/settings' && (method === 'PUT' || method === 'PATCH')) {
    const active = requirePermission(deps.session, 'settings');
    const body = await deps.readJsonBody(req);
    const current = getWorkspaceProfile(deps.db);
    const parsed = validateObject(body, {
      workspaceName: stringRule({ min: 2, max: 100, required: false, defaultValue: String(current?.workspaceName ?? 'CodeGraph') }),
      logoDataUrl: stringRule({ required: false, max: 450_000, trim: true, defaultValue: String(current?.logoDataUrl ?? '') }),
      largeFileLines: numberRule({ required: false, integer: true, min: 100, max: 5000, defaultValue: Number(current?.largeFileLines ?? 500) }),
      complexityLimit: numberRule({ required: false, integer: true, min: 5, max: 100, defaultValue: Number(current?.complexityLimit ?? 15) }),
      duplicateBlockSize: numberRule({ required: false, integer: true, min: 3, max: 50, defaultValue: Number(current?.duplicateBlockSize ?? 6) }),
      sessionIdleMinutes: numberRule({ required: false, integer: true, min: 5, max: 1440, defaultValue: Number(current?.sessionIdleMinutes ?? 60) }),
      defaultTheme: enumRule(['light', 'dark'] as const, { required: false, defaultValue: (current?.defaultTheme === 'dark' ? 'dark' : 'light') }),
      defaultDensity: enumRule(['comfortable', 'compact'] as const, { required: false, defaultValue: (current?.defaultDensity === 'compact' ? 'compact' : 'comfortable') }),
    });

    if (!parsed.ok) {
      deps.sendJson(res, 400, {
        code: 'VALIDATION_ERROR',
        message: parsed.errors[0]?.message ?? 'Invalid settings payload.',
        errors: parsed.errors,
        requestId: deps.requestId,
      });
      return true;
    }

    const v = parsed.value;
    const logoCheck = validateLogoDataUrl(v.logoDataUrl);
    if (!logoCheck.ok) {
      deps.sendJson(res, 400, {
        code: 'INVALID_LOGO',
        message: logoCheck.error ?? 'Invalid logo.',
        requestId: deps.requestId,
      });
      return true;
    }

    const now = new Date().toISOString();
    deps.db
      .prepare(
        `INSERT INTO workspace_profile (
           id, workspace_name, logo_data_url, logo_mime, large_file_lines, complexity_limit,
           duplicate_block_size, session_idle_minutes, default_theme, default_density, updated_by, updated_at
         ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           workspace_name = excluded.workspace_name,
           logo_data_url = excluded.logo_data_url,
           logo_mime = excluded.logo_mime,
           large_file_lines = excluded.large_file_lines,
           complexity_limit = excluded.complexity_limit,
           duplicate_block_size = excluded.duplicate_block_size,
           session_idle_minutes = excluded.session_idle_minutes,
           default_theme = excluded.default_theme,
           default_density = excluded.default_density,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .run(
        v.workspaceName,
        v.logoDataUrl,
        logoCheck.mime,
        v.largeFileLines,
        v.complexityLimit,
        v.duplicateBlockSize,
        v.sessionIdleMinutes,
        v.defaultTheme,
        v.defaultDensity,
        active.user.id,
        now,
      );

    deps.audit.record({
      eventType: 'SETTINGS_UPDATED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'workspace',
      targetId: 'default',
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Updated workspace settings (${v.workspaceName}).`,
    });

    deps.sendJson(res, 200, { workspace: getWorkspaceProfile(deps.db) });
    return true;
  }

  if (pathname === '/api/settings/ignore-rules' && method === 'POST') {
    const active = requirePermission(deps.session, 'settings');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      pattern: stringRule({ min: 1, max: 120 }),
      category: enumRule(['directory', 'glob', 'file'] as const, { required: false, defaultValue: 'directory' }),
      reason: stringRule({ required: false, max: 200, defaultValue: '' }),
      enabled: booleanRule({ required: false, defaultValue: true }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid rule.', requestId: deps.requestId });
      return true;
    }

    const id = `ign_${randomUUID().slice(0, 10)}`;
    deps.db
      .prepare(
        `INSERT INTO ignore_rules (id, pattern, category, reason, enabled, is_default)
         VALUES (?, ?, ?, ?, ?, 0)`,
      )
      .run(id, parsed.value.pattern, parsed.value.category, parsed.value.reason, parsed.value.enabled ? 1 : 0);

    deps.audit.record({
      eventType: 'IGNORE_RULE_CHANGED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'ignore_rule',
      targetId: id,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Added ignore pattern "${parsed.value.pattern}".`,
    });
    deps.sendJson(res, 201, { ignoreRules: listIgnorePatterns(deps.db) });
    return true;
  }

  const ignoreMatch = /^\/api\/settings\/ignore-rules\/([^/]+)$/.exec(pathname);
  if (ignoreMatch && method === 'DELETE') {
    const active = requirePermission(deps.session, 'settings');
    const id = decodeURIComponent(ignoreMatch[1]);
    deps.db.prepare('DELETE FROM ignore_rules WHERE id = ?').run(id);
    deps.audit.record({
      eventType: 'IGNORE_RULE_CHANGED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'ignore_rule',
      targetId: id,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Deleted ignore pattern ${id}.`,
    });
    deps.sendJson(res, 200, { ignoreRules: listIgnorePatterns(deps.db) });
    return true;
  }

  if (pathname === '/api/audit' && method === 'GET') {
    requirePermission(deps.session, 'audit');
    const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 200);
    const result = deps.audit.list({
      eventType: parsedUrl.searchParams.get('eventType') ?? undefined,
      actorUserId: parsedUrl.searchParams.get('actorUserId') ?? undefined,
      search: parsedUrl.searchParams.get('search') ?? undefined,
      from: parsedUrl.searchParams.get('from') ?? undefined,
      to: parsedUrl.searchParams.get('to') ?? undefined,
      limit,
      offset,
    });
    deps.sendJson(res, 200, result);
    return true;
  }

  if (pathname === '/api/notifications' && method === 'GET') {
    const active = requirePermission(deps.session, 'home');
    const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 30, 100);
    const rows = deps.db
      .prepare(
        `SELECT id, kind, title, body, link, read_at, created_at
         FROM notifications WHERE user_id = ?
         ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(active.user.id, limit, offset) as Array<Record<string, unknown>>;
    const unreadRow = deps.db
      .prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND read_at IS NULL')
      .get(active.user.id) as { count?: number } | undefined;

    deps.sendJson(res, 200, {
      items: rows.map((r) => ({
        id: String(r.id),
        kind: String(r.kind),
        title: String(r.title),
        body: String(r.body),
        link: r.link ? String(r.link) : null,
        readAt: r.read_at ? String(r.read_at) : null,
        createdAt: String(r.created_at),
      })),
      unreadCount: Number(unreadRow?.count ?? 0),
    });
    return true;
  }

  const readMatch = /^\/api\/notifications\/([^/]+)\/read$/.exec(pathname);
  if (readMatch && method === 'POST') {
    const active = requirePermission(deps.session, 'home');
    const id = decodeURIComponent(readMatch[1]);
    deps.db
      .prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?')
      .run(new Date().toISOString(), id, active.user.id);
    deps.sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

