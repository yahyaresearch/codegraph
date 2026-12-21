import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuditService } from '../security/audit_service.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import type { BackupService } from '../storage/backup_service.ts';
import { parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';

export interface BackupRouteDeps {
  backup: BackupService;
  audit: AuditService;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  getIp: (req: IncomingMessage) => string;
  requestId: string;
}

export async function handleBackupRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: BackupRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/backup')) return false;

  if (method === 'GET' && pathname === '/api/backup/logs') {
    requirePermission(deps.session, 'backup');
    const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 200);
    const logs = deps.backup.listLogs(limit, offset);
    deps.sendJson(res, 200, {
      ...logs,
      dbSizeBytes: deps.backup.getDatabaseSizeBytes(),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/backup/create') {
    const active = requirePermission(deps.session, 'backup');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      passphrase: stringRule({ required: false, min: 0, max: 200, trim: false, defaultValue: '' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid backup input.', requestId: deps.requestId });
      return true;
    }

    const passphrase = parsed.value.passphrase;
    if (passphrase && passphrase.length < 6) {
      deps.sendJson(res, 400, { code: 'WEAK_PASSPHRASE', message: 'Encryption passphrase must be at least 6 characters.', requestId: deps.requestId });
      return true;
    }

    const result = deps.backup.createHotBackup({
      passphrase: passphrase || undefined,
      actorUserId: active.user.id,
      action: 'BACKUP',
    });

    deps.audit.record({
      eventType: 'BACKUP_CREATED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'backup',
      targetId: result.filename,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Created ${result.encrypted ? 'encrypted ' : ''}backup ${result.filename} (${result.sizeBytes} bytes).`,
    });

    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': result.buffer.length,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'Cache-Control': 'no-store',
    });
    res.end(result.buffer);
    return true;
  }

  if (method === 'POST' && pathname === '/api/backup/restore') {
    const active = requirePermission(deps.session, 'backup');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      fileBase64: stringRule({ min: 16, max: 60 * 1024 * 1024 }),
      filename: stringRule({ required: false, max: 160, defaultValue: 'uploaded-backup.sqlite' }),
      passphrase: stringRule({ required: false, max: 200, trim: false, defaultValue: '' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid restore payload.', requestId: deps.requestId });
      return true;
    }

    const payload = Buffer.from(parsed.value.fileBase64, 'base64');
    const restored = deps.backup.verifyAndRestoreBackup({
      payload,
      passphrase: parsed.value.passphrase || undefined,
      actorUserId: active.user.id,
      filename: parsed.value.filename,
    });

    deps.audit.record({
      eventType: 'BACKUP_RESTORED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'backup',
      targetId: parsed.value.filename,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Staged restore of ${parsed.value.filename}; safety backup ${restored.autoBackupFilename}.`,
    });

    deps.sendJson(res, 200, restored);
    return true;
  }

  return false;
}

