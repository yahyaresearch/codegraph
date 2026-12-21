import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type UserRole = 'OWNER' | 'ADMIN' | 'ANALYST' | 'VIEWER';

export type RoutePermissionGroup =
  | 'home'
  | 'projects'
  | 'scans'
  | 'findings'
  | 'jobs'
  | 'settings'
  | 'users'
  | 'backup'
  | 'audit'
  | 'help';

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  passwordChangedAt: string;
  createdAt: string;
}

export class AuthError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 10;

const ROLE_PERMISSION_MAP: Record<UserRole, ReadonlySet<RoutePermissionGroup>> = {
  OWNER: new Set(['home', 'projects', 'scans', 'findings', 'jobs', 'settings', 'users', 'backup', 'audit', 'help']),
  ADMIN: new Set(['home', 'projects', 'scans', 'findings', 'jobs', 'settings', 'users', 'audit', 'help']),
  ANALYST: new Set(['home', 'projects', 'scans', 'findings', 'jobs', 'help']),
  VIEWER: new Set(['home', 'projects', 'findings', 'jobs', 'help']),
};

export function hasRolePermission(role: UserRole, group: RoutePermissionGroup): boolean {
  return ROLE_PERMISSION_MAP[role]?.has(group) ?? false;
}

export function getPermissionsForRole(role: UserRole): RoutePermissionGroup[] {
  return [...(ROLE_PERMISSION_MAP[role] ?? [])];
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function hashResetCode(code: string): string {
  return createHash('sha256').update(code.trim().toUpperCase(), 'utf8').digest('hex');
}

export function validatePasswordRules(password: string, email: string): string | null {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  }
  if (password.length > 200) {
    return 'Password must be 200 characters or fewer.';
  }
  if (email && password.trim().toLowerCase() === email.trim().toLowerCase()) {
    return 'Password cannot be the same as your email address.';
  }
  return null;
}

function mapPublicUser(r: Record<string, unknown>): PublicUser {
  return {
    id: String(r.id),
    email: String(r.email),
    displayName: String(r.display_name),
    role: String(r.role) as UserRole,
    isActive: Number(r.is_active) === 1,
    failedAttempts: Number(r.failed_attempts ?? 0),
    lockedUntil: r.locked_until ? String(r.locked_until) : null,
    lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
    passwordChangedAt: String(r.password_changed_at),
    createdAt: String(r.created_at),
  };
}

export class AuthService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public isUsersTableEmpty(): boolean {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count?: number } | undefined;
    return Number(row?.count ?? 0) === 0;
  }

  public getUserById(id: string): PublicUser | null {
    const row = this.db
      .prepare(
        `SELECT id, email, display_name, role, is_active, failed_attempts, locked_until,
                last_login_at, password_changed_at, created_at
         FROM users WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapPublicUser(row) : null;
  }

  public getUserByEmail(email: string): PublicUser | null {
    const row = this.db
      .prepare(
        `SELECT id, email, display_name, role, is_active, failed_attempts, locked_until,
                last_login_at, password_changed_at, created_at
         FROM users WHERE email = ?`,
      )
      .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
    return row ? mapPublicUser(row) : null;
  }

  public listUsers(limit = 50, offset = 0): { items: PublicUser[]; total: number; limit: number; offset: number } {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));
    const countRow = this.db.prepare('SELECT COUNT(*) AS total FROM users').get() as { total?: number } | undefined;
    const rows = this.db
      .prepare(
        `SELECT id, email, display_name, role, is_active, failed_attempts, locked_until,
                last_login_at, password_changed_at, created_at
         FROM users ORDER BY created_at ASC LIMIT ? OFFSET ?`,
      )
      .all(safeLimit, safeOffset) as Array<Record<string, unknown>>;

    return {
      items: rows.map(mapPublicUser),
      total: Number(countRow?.total ?? 0),
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  public createUser(params: {
    email: string;
    displayName: string;
    password: string;
    role: UserRole;
  }): PublicUser {
    const email = params.email.trim().toLowerCase();
    const displayName = params.displayName.trim();
    const pwErr = validatePasswordRules(params.password, email);
    if (pwErr) throw new AuthError(400, 'WEAK_PASSWORD', pwErr);

    const existing = this.getUserByEmail(email);
    if (existing) {
      throw new AuthError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(params.password);

    this.db
      .prepare(
        `INSERT INTO users (id, email, display_name, password_hash, role, is_active,
          failed_attempts, password_changed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
      )
      .run(id, email, displayName, passwordHash, params.role, now, now, now);

    return this.getUserById(id)!;
  }

  public verifyLogin(emailRaw: string, password: string, ipAddress = ''): PublicUser {
    const email = emailRaw.trim().toLowerCase();
    const now = new Date();
    const nowIso = now.toISOString();

    const row = this.db
      .prepare(
        `SELECT id, email, display_name, password_hash, role, is_active, failed_attempts,
                locked_until, last_login_at, password_changed_at, created_at
         FROM users WHERE email = ?`,
      )
      .get(email) as Record<string, unknown> | undefined;

    if (!row) {
      this.logAttempt(email, ipAddress, false, 'unknown_email');
      throw new AuthError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const userId = String(row.id);
    if (Number(row.is_active) !== 1) {
      this.logAttempt(email, ipAddress, false, 'account_disabled');
      throw new AuthError(403, 'ACCOUNT_DISABLED', 'This account has been disabled by an administrator.');
    }

    if (row.locked_until) {
      const lockedUntilMs = Date.parse(String(row.locked_until));
      if (Number.isFinite(lockedUntilMs) && lockedUntilMs > now.getTime()) {
        const minsLeft = Math.max(1, Math.ceil((lockedUntilMs - now.getTime()) / 60_000));
        this.logAttempt(email, ipAddress, false, 'account_locked');
        throw new AuthError(
          423,
          'ACCOUNT_LOCKED',
          `Too many failed attempts. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.`,
        );
      }
    }

    const valid = verifyPassword(password, String(row.password_hash));
    if (!valid) {
      const nextAttempts = Number(row.failed_attempts ?? 0) + 1;
      const shouldLock = nextAttempts >= LOCKOUT_THRESHOLD;
      const lockedUntil = shouldLock ? new Date(now.getTime() + LOCKOUT_DURATION_MS).toISOString() : null;

      this.db
        .prepare(`UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?`)
        .run(nextAttempts, lockedUntil, nowIso, userId);

      this.logAttempt(email, ipAddress, false, shouldLock ? 'locked_out' : 'wrong_password');

      if (shouldLock) {
        throw new AuthError(
          423,
          'ACCOUNT_LOCKED',
          'Account locked for 15 minutes after 5 failed sign-in attempts.',
        );
      }
      throw new AuthError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    this.db
      .prepare(
        `UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nowIso, nowIso, userId);

    this.logAttempt(email, ipAddress, true, 'ok');
    return this.getUserById(userId)!;
  }

  public changePassword(userId: string, currentPassword: string, newPassword: string): void {
    const row = this.db
      .prepare('SELECT email, password_hash FROM users WHERE id = ?')
      .get(userId) as { email?: string; password_hash?: string } | undefined;
    if (!row?.password_hash || !row.email) {
      throw new AuthError(404, 'USER_NOT_FOUND', 'User account not found.');
    }
    if (!verifyPassword(currentPassword, row.password_hash)) {
      throw new AuthError(401, 'WRONG_PASSWORD', 'Current password is incorrect.');
    }
    const err = validatePasswordRules(newPassword, row.email);
    if (err) throw new AuthError(400, 'WEAK_PASSWORD', err);

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?')
      .run(hashPassword(newPassword), now, now, userId);
  }

  public issueResetCode(targetUserId: string, issuedByUserId: string): { code: string; expiresAt: string } {
    const user = this.getUserById(targetUserId);
    if (!user) throw new AuthError(404, 'USER_NOT_FOUND', 'Target user not found.');

    const rawCode = randomBytes(6).toString('hex').toUpperCase();
    const codeHash = hashResetCode(rawCode);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO password_resets (id, user_id, code_hash, issued_by, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(randomUUID(), targetUserId, codeHash, issuedByUserId, expiresAt);

    return { code: rawCode, expiresAt };
  }

  public consumeResetCode(emailRaw: string, code: string, newPassword: string): PublicUser {
    const email = emailRaw.trim().toLowerCase();
    const user = this.getUserByEmail(email);
    if (!user) throw new AuthError(400, 'INVALID_CODE', 'Invalid reset code or email.');

    const codeHash = hashResetCode(code);
    const row = this.db
      .prepare(
        `SELECT id, expires_at, used_at FROM password_resets
         WHERE user_id = ? AND code_hash = ? LIMIT 1`,
      )
      .get(user.id, codeHash) as { id?: string; expires_at?: string; used_at?: string | null } | undefined;

    if (!row?.id || row.used_at) {
      throw new AuthError(400, 'INVALID_CODE', 'Reset code is invalid or has already been used.');
    }
    if (Date.parse(String(row.expires_at)) < Date.now()) {
      throw new AuthError(400, 'CODE_EXPIRED', 'Reset code has expired. Request a new code from an admin.');
    }

    const pwErr = validatePasswordRules(newPassword, email);
    if (pwErr) throw new AuthError(400, 'WEAK_PASSWORD', pwErr);

    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, row.id);
      this.db
        .prepare(
          `UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL,
             password_changed_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(hashPassword(newPassword), now, now, user.id);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getUserById(user.id)!;
  }

  public updateUserRole(targetUserId: string, nextRole: UserRole): PublicUser {
    const user = this.getUserById(targetUserId);
    if (!user) throw new AuthError(404, 'USER_NOT_FOUND', 'User not found.');
    if (user.role === 'OWNER' && nextRole !== 'OWNER') {
      throw new AuthError(403, 'PROTECTED_OWNER', 'The workspace OWNER role cannot be downgraded.');
    }
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(nextRole, now, targetUserId);
    return this.getUserById(targetUserId)!;
  }

  public setUserActive(targetUserId: string, isActive: boolean): PublicUser {
    const user = this.getUserById(targetUserId);
    if (!user) throw new AuthError(404, 'USER_NOT_FOUND', 'User not found.');
    if (user.role === 'OWNER' && !isActive) {
      throw new AuthError(403, 'PROTECTED_OWNER', 'The workspace OWNER account cannot be disabled.');
    }
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(isActive ? 1 : 0, now, targetUserId);
    return this.getUserById(targetUserId)!;
  }

  private logAttempt(email: string, ipAddress: string, succeeded: boolean, reason: string): void {
    try {
      this.db
        .prepare(
          `INSERT INTO login_attempts (id, email, ip_address, succeeded, reason, attempted_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(randomUUID(), email, ipAddress, succeeded ? 1 : 0, reason, new Date().toISOString());
    } catch {
      // Do not mask login outcomes with audit log write errors.
    }
  }
}

