import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type AuditEventType =
  | 'SETUP_COMPLETED'
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'LOGOUT_ALL'
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_RESET_ISSUED'
  | 'PASSWORD_RESET_USED'
  | 'USER_CREATED'
  | 'USER_ROLE_CHANGED'
  | 'USER_DISABLED'
  | 'USER_ENABLED'
  | 'SETTINGS_UPDATED'
  | 'IGNORE_RULE_CHANGED'
  | 'BACKUP_CREATED'
  | 'BACKUP_RESTORED'
  | 'SCAN_STARTED'
  | 'SCAN_COMPLETED'
  | 'SCAN_FAILED'
  | 'SCAN_CANCELLED';

export interface AuditEntry {
  id: string;
  eventType: AuditEventType;
  actorUserId: string | null;
  actorEmail: string | null;
  targetType: string;
  targetId: string;
  ipAddress: string;
  requestId: string;
  summary: string;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface AuditFilter {
  eventType?: string;
  actorUserId?: string;
  search?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export class AuditService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public record(params: {
    eventType: AuditEventType;
    actorUserId?: string | null;
    actorEmail?: string | null;
    targetType?: string;
    targetId?: string;
    ipAddress?: string;
    requestId?: string;
    summary: string;
    meta?: Record<string, unknown>;
  }): AuditEntry {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const safeMeta = params.meta ?? {};

    this.db
      .prepare(
        `INSERT INTO audit_log (
           id, event_type, actor_user_id, actor_email, target_type, target_id,
           ip_address, request_id, summary, meta_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.eventType,
        params.actorUserId ?? null,
        params.actorEmail ?? null,
        params.targetType ?? '',
        params.targetId ?? '',
        params.ipAddress ?? '',
        params.requestId ?? '',
        params.summary,
        JSON.stringify(safeMeta),
        createdAt,
      );

    return {
      id,
      eventType: params.eventType,
      actorUserId: params.actorUserId ?? null,
      actorEmail: params.actorEmail ?? null,
      targetType: params.targetType ?? '',
      targetId: params.targetId ?? '',
      ipAddress: params.ipAddress ?? '',
      requestId: params.requestId ?? '',
      summary: params.summary,
      meta: safeMeta,
      createdAt,
    };
  }

  public list(filter: AuditFilter = {}): { items: AuditEntry[]; total: number; limit: number; offset: number } {
    const limit = Math.max(1, Math.min(200, Math.trunc(filter.limit ?? 50)));
    const offset = Math.max(0, Math.trunc(filter.offset ?? 0));

    const where: string[] = [];
    const args: Array<string | number> = [];

    if (filter.eventType && filter.eventType.trim()) {
      where.push('event_type = ?');
      args.push(filter.eventType.trim());
    }
    if (filter.actorUserId && filter.actorUserId.trim()) {
      where.push('actor_user_id = ?');
      args.push(filter.actorUserId.trim());
    }
    if (filter.from && filter.from.trim()) {
      where.push('created_at >= ?');
      args.push(filter.from.trim());
    }
    if (filter.to && filter.to.trim()) {
      where.push('created_at <= ?');
      args.push(filter.to.trim());
    }
    if (filter.search && filter.search.trim()) {
      const pattern = `%${filter.search.trim()}%`;
      where.push('(summary LIKE ? OR actor_email LIKE ? OR target_id LIKE ?)');
      args.push(pattern, pattern, pattern);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM audit_log ${whereSql}`)
      .get(...args) as { total?: number } | undefined;
    const total = Number(countRow?.total ?? 0);

    const rows = this.db
      .prepare(
        `SELECT id, event_type, actor_user_id, actor_email, target_type, target_id,
                ip_address, request_id, summary, meta_json, created_at
         FROM audit_log ${whereSql}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...args, limit, offset) as Array<Record<string, unknown>>;

    const items = rows.map((r) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(String(r.meta_json ?? '{}')) as Record<string, unknown>;
      } catch {
        meta = {};
      }
      return {
        id: String(r.id),
        eventType: String(r.event_type) as AuditEventType,
        actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
        actorEmail: r.actor_email ? String(r.actor_email) : null,
        targetType: String(r.target_type ?? ''),
        targetId: String(r.target_id ?? ''),
        ipAddress: String(r.ip_address ?? ''),
        requestId: String(r.request_id ?? ''),
        summary: String(r.summary ?? ''),
        meta,
        createdAt: String(r.created_at),
      };
    });

    return { items, total, limit, offset };
  }
}

