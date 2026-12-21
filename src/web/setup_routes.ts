import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { AuthError, AuthService, validatePasswordRules } from '../security/auth_service.ts';
import type { AuditService } from '../security/audit_service.ts';
import type { SessionService } from '../security/session_middleware.ts';
import { booleanRule, enumRule, numberRule, stringRule, validateObject } from '../validation/validator.ts';

export interface SetupRouteDeps {
  db: DatabaseSync;
  auth: AuthService;
  sessions: SessionService;
  audit: AuditService;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  getIp: (req: IncomingMessage) => string;
  requestId: string;
}

export function getWorkspaceProfile(db: DatabaseSync): Record<string, unknown> | null {
  try {
    const row = db
      .prepare('SELECT * FROM workspace_profile WHERE id = ?')
      .get('default') as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      workspaceName: String(row.workspace_name),
      logoDataUrl: String(row.logo_data_url ?? ''),
      logoMime: String(row.logo_mime ?? ''),
      largeFileLines: Number(row.large_file_lines ?? 500),
      complexityLimit: Number(row.complexity_limit ?? 15),
      duplicateBlockSize: Number(row.duplicate_block_size ?? 6),
      sessionIdleMinutes: Number(row.session_idle_minutes ?? 60),
      defaultTheme: String(row.default_theme ?? 'light'),
      defaultDensity: String(row.default_density ?? 'comfortable'),
      updatedAt: String(row.updated_at ?? ''),
    };
  } catch {
    return null;
  }
}

export async function handleSetupRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  deps: SetupRouteDeps,
): Promise<boolean> {
  if (pathname !== '/api/setup' && pathname !== '/api/setup/status') {
    return false;
  }

  if (method === 'GET' && pathname === '/api/setup/status') {
    const needsSetup = deps.auth.isUsersTableEmpty();
    const profile = getWorkspaceProfile(deps.db);
    deps.sendJson(res, 200, {
      needsSetup,
      locked: !needsSetup,
      workspaceName: profile ? profile.workspaceName : '',
      defaultTheme: profile ? profile.defaultTheme : 'light',
      defaultDensity: profile ? profile.defaultDensity : 'comfortable',
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/setup') {
    if (!deps.auth.isUsersTableEmpty()) {
      throw new AuthError(403, 'SETUP_LOCKED', 'Initial setup has already been completed and is permanently locked.');
    }

    const body = await deps.readJsonBody(req);
    const parsed = validateObject(
      body,
      {
        workspaceName: stringRule({ min: 2, max: 100 }),
        ownerName: stringRule({ min: 2, max: 100 }),
        email: stringRule({ email: true, max: 160 }),
        password: stringRule({ min: 10, max: 200, trim: false }),
        confirmPassword: stringRule({ min: 10, max: 200, trim: false }),
        largeFileLines: numberRule({ required: false, integer: true, min: 100, max: 5000, defaultValue: 500 }),
        complexityLimit: numberRule({ required: false, integer: true, min: 5, max: 100, defaultValue: 15 }),
        duplicateBlockSize: numberRule({ required: false, integer: true, min: 3, max: 50, defaultValue: 6 }),
        sessionIdleMinutes: numberRule({ required: false, integer: true, min: 5, max: 1440, defaultValue: 60 }),
        defaultTheme: enumRule(['light', 'dark'] as const, { required: false, defaultValue: 'light' }),
        defaultDensity: enumRule(['comfortable', 'compact'] as const, { required: false, defaultValue: 'comfortable' }),
        acceptLocalOnly: booleanRule({ required: false, defaultValue: true }),
      },
      (obj) => {
        const issues = [];
        if (obj.password !== obj.confirmPassword) {
          issues.push({ field: 'confirmPassword', code: 'MISMATCH', message: 'Passwords do not match.' });
        }
        const pwErr = validatePasswordRules(obj.password, obj.email);
        if (pwErr) {
          issues.push({ field: 'password', code: 'WEAK_PASSWORD', message: pwErr });
        }
        return issues;
      },
    );

    if (!parsed.ok) {
      deps.sendJson(res, 400, {
        code: 'VALIDATION_ERROR',
        message: parsed.errors[0]?.message ?? 'Invalid setup input.',
        errors: parsed.errors,
        requestId: deps.requestId,
      });
      return true;
    }

    const v = parsed.value;
    const now = new Date().toISOString();
    const owner = deps.auth.createUser({
      email: v.email,
      displayName: v.ownerName,
      password: v.password,
      role: 'OWNER',
    });

    deps.db
      .prepare(
        `INSERT INTO workspace_profile (
           id, workspace_name, logo_data_url, logo_mime, large_file_lines, complexity_limit,
           duplicate_block_size, session_idle_minutes, default_theme, default_density, updated_by, updated_at
         ) VALUES ('default', ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           workspace_name = excluded.workspace_name,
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
        v.largeFileLines,
        v.complexityLimit,
        v.duplicateBlockSize,
        v.sessionIdleMinutes,
        v.defaultTheme,
        v.defaultDensity,
        owner.id,
        now,
      );

    const ip = deps.getIp(req);
    const ua = String(req.headers['user-agent'] ?? '');
    const session = deps.sessions.createSession(owner.id, ip, ua);
    deps.sessions.setSessionCookie(req, res, session.token);

    deps.audit.record({
      eventType: 'SETUP_COMPLETED',
      actorUserId: owner.id,
      actorEmail: owner.email,
      targetType: 'workspace',
      targetId: 'default',
      ipAddress: ip,
      requestId: deps.requestId,
      summary: `Initial workspace setup completed for "${v.workspaceName}".`,
    });

    deps.sendJson(res, 201, {
      user: owner,
      workspace: getWorkspaceProfile(deps.db),
      setupLocked: true,
    });
    return true;
  }

  return false;
}

