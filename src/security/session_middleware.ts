import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import {
  AuthError,
  AuthService,
  getPermissionsForRole,
  hasRolePermission,
  type PublicUser,
  type RoutePermissionGroup,
} from './auth_service.ts';
import { isRequestHttps } from '../web/security_headers.ts';

export const SESSION_COOKIE_NAME = 'cg_session';
export const DEFAULT_IDLE_MINUTES = 60;
export const ABSOLUTE_SESSION_HOURS = 24;

export interface ActiveSession {
  sessionId: string;
  user: PublicUser;
  permissions: RoutePermissionGroup[];
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface SessionSummaryRow {
  id: string;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function parseCookies(headerValue: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headerValue) return out;
  for (const part of headerValue.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export class SessionService {
  private readonly db: DatabaseSync;
  private readonly auth: AuthService;

  constructor(db: DatabaseSync, auth: AuthService) {
    this.db = db;
    this.auth = auth;
  }

  public getIdleTimeoutMinutes(): number {
    try {
      const row = this.db
        .prepare('SELECT session_idle_minutes FROM workspace_profile WHERE id = ?')
        .get('default') as { session_idle_minutes?: number } | undefined;
      const mins = Number(row?.session_idle_minutes ?? DEFAULT_IDLE_MINUTES);
      return Number.isFinite(mins) ? Math.max(5, Math.min(1440, mins)) : DEFAULT_IDLE_MINUTES;
    } catch {
      return DEFAULT_IDLE_MINUTES;
    }
  }

  public createSession(userId: string, ipAddress: string, userAgent: string): { token: string; sessionId: string; expiresAt: string } {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const sessionId = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ABSOLUTE_SESSION_HOURS * 3600 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO user_sessions (id, user_id, token_hash, ip_address, user_agent, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(sessionId, userId, tokenHash, ipAddress, userAgent.slice(0, 240), now.toISOString(), now.toISOString(), expiresAt);

    return { token, sessionId, expiresAt };
  }

  public setSessionCookie(req: IncomingMessage, res: ServerResponse, token: string): void {
    const maxAge = ABSOLUTE_SESSION_HOURS * 3600;
    const secure = isRequestHttps(req) ? '; Secure' : '';
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
    res.setHeader('Set-Cookie', cookie);
  }

  public clearSessionCookie(req: IncomingMessage, res: ServerResponse): void {
    const secure = isRequestHttps(req) ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
  }

  public resolveRequestSession(req: IncomingMessage): ActiveSession | null {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken) return null;

    const tokenHash = hashToken(rawToken);
    const row = this.db
      .prepare(
        `SELECT id, user_id, ip_address, user_agent, created_at, last_seen_at, expires_at, revoked_at
         FROM user_sessions WHERE token_hash = ? LIMIT 1`,
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!row || row.revoked_at) return null;

    const nowMs = Date.now();
    const expiresMs = Date.parse(String(row.expires_at));
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return null;

    const idleMs = this.getIdleTimeoutMinutes() * 60 * 1000;
    const lastSeenMs = Date.parse(String(row.last_seen_at));
    if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > idleMs) {
      this.revokeSessionById(String(row.id));
      return null;
    }

    const user = this.auth.getUserById(String(row.user_id));
    if (!user || !user.isActive) return null;

    const nowIso = new Date(nowMs).toISOString();
    // Refresh last_seen at most once every 30s to avoid unnecessary SQLite writes.
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs > 30_000) {
      this.db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, String(row.id));
    }

    return {
      sessionId: String(row.id),
      user,
      permissions: getPermissionsForRole(user.role),
      ipAddress: String(row.ip_address ?? ''),
      userAgent: String(row.user_agent ?? ''),
      createdAt: String(row.created_at),
      lastSeenAt: nowIso,
      expiresAt: String(row.expires_at),
    };
  }

  public revokeSessionById(sessionId: string): void {
    this.db
      .prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), sessionId);
  }

  public revokeAllForUser(userId: string): number {
    const res = this.db
      .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), userId);
    return Number(res.changes ?? 0);
  }

  public listActiveSessions(userId: string, currentSessionId: string): SessionSummaryRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, ip_address, user_agent, created_at, last_seen_at, expires_at
         FROM user_sessions
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
         ORDER BY last_seen_at DESC`,
      )
      .all(userId, new Date().toISOString()) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      ipAddress: String(r.ip_address ?? ''),
      userAgent: String(r.user_agent ?? ''),
      createdAt: String(r.created_at),
      lastSeenAt: String(r.last_seen_at),
      expiresAt: String(r.expires_at),
      isCurrent: String(r.id) === currentSessionId,
    }));
  }
}

export function requireAuth(session: ActiveSession | null): ActiveSession {
  if (!session) {
    throw new AuthError(401, 'UNAUTHORIZED', 'Please sign in to continue.');
  }
  return session;
}

export function requirePermission(session: ActiveSession | null, group: RoutePermissionGroup): ActiveSession {
  const active = requireAuth(session);
  if (!hasRolePermission(active.user.role, group)) {
    throw new AuthError(403, 'FORBIDDEN', `Your role (${active.user.role}) does not have permission for ${group}.`);
  }
  return active;
}

