import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, AuthService, type UserRole } from '../security/auth_service.ts';
import type { AuditService } from '../security/audit_service.ts';
import {
  requireAuth,
  requirePermission,
  type ActiveSession,
  type SessionService,
} from '../security/session_middleware.ts';
import { booleanRule, enumRule, parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';

export interface AuthRouteDeps {
  auth: AuthService;
  sessions: SessionService;
  audit: AuditService;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  getIp: (req: IncomingMessage) => string;
  requestId: string;
}

const ASSIGNABLE_ROLES = ['ADMIN', 'ANALYST', 'VIEWER'] as const;

export async function handleAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: AuthRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/auth/')) return false;

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      email: stringRule({ email: true, max: 160 }),
      password: stringRule({ min: 1, max: 200, trim: false }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, {
        code: 'VALIDATION_ERROR',
        message: parsed.errors[0]?.message ?? 'Email and password are required.',
        requestId: deps.requestId,
      });
      return true;
    }

    const ip = deps.getIp(req);
    try {
      const user = deps.auth.verifyLogin(parsed.value.email, parsed.value.password, ip);
      const created = deps.sessions.createSession(user.id, ip, String(req.headers['user-agent'] ?? ''));
      deps.sessions.setSessionCookie(req, res, created.token);
      deps.audit.record({
        eventType: 'LOGIN_SUCCESS',
        actorUserId: user.id,
        actorEmail: user.email,
        ipAddress: ip,
        requestId: deps.requestId,
        summary: `Signed in as ${user.email}.`,
      });
      deps.sendJson(res, 200, { user, expiresAt: created.expiresAt });
    } catch (err) {
      deps.audit.record({
        eventType: 'LOGIN_FAILED',
        actorEmail: parsed.value.email,
        ipAddress: ip,
        requestId: deps.requestId,
        summary: `Failed sign-in attempt for ${parsed.value.email}.`,
      });
      throw err;
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/reset-password') {
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      email: stringRule({ email: true, max: 160 }),
      code: stringRule({ min: 6, max: 32 }),
      newPassword: stringRule({ min: 10, max: 200, trim: false }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, {
        code: 'VALIDATION_ERROR',
        message: parsed.errors[0]?.message ?? 'Invalid reset request.',
        requestId: deps.requestId,
      });
      return true;
    }

    const user = deps.auth.consumeResetCode(parsed.value.email, parsed.value.code, parsed.value.newPassword);
    deps.sessions.revokeAllForUser(user.id);
    deps.audit.record({
      eventType: 'PASSWORD_RESET_USED',
      actorUserId: user.id,
      actorEmail: user.email,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Password reset completed using one-time code for ${user.email}.`,
    });
    deps.sendJson(res, 200, { ok: true, user });
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    if (deps.session) {
      deps.sessions.revokeSessionById(deps.session.sessionId);
      deps.audit.record({
        eventType: 'LOGOUT',
        actorUserId: deps.session.user.id,
        actorEmail: deps.session.user.email,
        ipAddress: deps.getIp(req),
        requestId: deps.requestId,
        summary: `Signed out.`,
      });
    }
    deps.sessions.clearSessionCookie(req, res);
    deps.sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/logout-all') {
    const active = requireAuth(deps.session);
    const revokedCount = deps.sessions.revokeAllForUser(active.user.id);
    deps.sessions.clearSessionCookie(req, res);
    deps.audit.record({
      eventType: 'LOGOUT_ALL',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Revoked ${revokedCount} active sessions.`,
    });
    deps.sendJson(res, 200, { ok: true, revokedCount });
    return true;
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const active = requireAuth(deps.session);
    deps.sendJson(res, 200, {
      user: active.user,
      permissions: active.permissions,
      sessionId: active.sessionId,
      expiresAt: active.expiresAt,
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/auth/sessions') {
    const active = requireAuth(deps.session);
    deps.sendJson(res, 200, {
      sessions: deps.sessions.listActiveSessions(active.user.id, active.sessionId),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/change-password') {
    const active = requireAuth(deps.session);
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      currentPassword: stringRule({ min: 1, max: 200, trim: false }),
      newPassword: stringRule({ min: 10, max: 200, trim: false }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, {
        code: 'VALIDATION_ERROR',
        message: parsed.errors[0]?.message ?? 'Invalid password input.',
        requestId: deps.requestId,
      });
      return true;
    }

    deps.auth.changePassword(active.user.id, parsed.value.currentPassword, parsed.value.newPassword);
    deps.audit.record({
      eventType: 'PASSWORD_CHANGED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Changed own password.`,
    });
    deps.sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === '/api/auth/users' && method === 'GET') {
    requirePermission(deps.session, 'users');
    const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 200);
    deps.sendJson(res, 200, deps.auth.listUsers(limit, offset));
    return true;
  }

  if (pathname === '/api/auth/users' && method === 'POST') {
    const active = requirePermission(deps.session, 'users');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      email: stringRule({ email: true, max: 160 }),
      displayName: stringRule({ min: 2, max: 100 }),
      password: stringRule({ min: 10, max: 200, trim: false }),
      role: enumRule(ASSIGNABLE_ROLES, { defaultValue: 'VIEWER' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, {
        code: 'VALIDATION_ERROR',
        message: parsed.errors[0]?.message ?? 'Invalid user details.',
        errors: parsed.errors,
        requestId: deps.requestId,
      });
      return true;
    }

    const created = deps.auth.createUser({
      email: parsed.value.email,
      displayName: parsed.value.displayName,
      password: parsed.value.password,
      role: parsed.value.role as UserRole,
    });

    deps.audit.record({
      eventType: 'USER_CREATED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'user',
      targetId: created.id,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Created user ${created.email} with role ${created.role}.`,
    });
    deps.sendJson(res, 201, { user: created });
    return true;
  }

  const userActionMatch = /^\/api\/auth\/users\/([^/]+)\/(role|status|reset-code)$/.exec(pathname);
  if (userActionMatch) {
    const active = requirePermission(deps.session, 'users');
    const targetId = decodeURIComponent(userActionMatch[1]);
    const action = userActionMatch[2];

    if (action === 'role' && (method === 'PATCH' || method === 'PUT')) {
      const body = await deps.readJsonBody(req);
      const parsed = validateObject(body, { role: enumRule(ASSIGNABLE_ROLES) });
      if (!parsed.ok) {
        throw new AuthError(400, 'VALIDATION_ERROR', parsed.errors[0]?.message ?? 'Invalid role.');
      }
      const updated = deps.auth.updateUserRole(targetId, parsed.value.role as UserRole);
      deps.audit.record({
        eventType: 'USER_ROLE_CHANGED',
        actorUserId: active.user.id,
        actorEmail: active.user.email,
        targetType: 'user',
        targetId: updated.id,
        ipAddress: deps.getIp(req),
        requestId: deps.requestId,
        summary: `Changed role of ${updated.email} to ${updated.role}.`,
      });
      deps.sendJson(res, 200, { user: updated });
      return true;
    }

    if (action === 'status' && (method === 'PATCH' || method === 'PUT')) {
      const body = await deps.readJsonBody(req);
      const parsed = validateObject(body, { isActive: booleanRule({ required: true }) });
      if (!parsed.ok) {
        throw new AuthError(400, 'VALIDATION_ERROR', 'isActive boolean is required.');
      }
      const updated = deps.auth.setUserActive(targetId, parsed.value.isActive);
      if (!parsed.value.isActive) deps.sessions.revokeAllForUser(targetId);
      deps.audit.record({
        eventType: parsed.value.isActive ? 'USER_ENABLED' : 'USER_DISABLED',
        actorUserId: active.user.id,
        actorEmail: active.user.email,
        targetType: 'user',
        targetId: updated.id,
        ipAddress: deps.getIp(req),
        requestId: deps.requestId,
        summary: `${parsed.value.isActive ? 'Enabled' : 'Disabled'} user ${updated.email}.`,
      });
      deps.sendJson(res, 200, { user: updated });
      return true;
    }

    if (action === 'reset-code' && method === 'POST') {
      const issued = deps.auth.issueResetCode(targetId, active.user.id);
      deps.audit.record({
        eventType: 'PASSWORD_RESET_ISSUED',
        actorUserId: active.user.id,
        actorEmail: active.user.email,
        targetType: 'user',
        targetId,
        ipAddress: deps.getIp(req),
        requestId: deps.requestId,
        summary: `Issued one-time password reset code.`,
      });
      deps.sendJson(res, 200, issued);
      return true;
    }
  }

  return false;
}

