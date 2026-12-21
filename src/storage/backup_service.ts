import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MAGIC_HEADER = Buffer.from('CGBK1\0', 'ascii');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

export interface BackupLogEntry {
  id: string;
  action: 'BACKUP' | 'RESTORE' | 'AUTO_BACKUP';
  filename: string;
  fileSizeBytes: number;
  encrypted: boolean;
  integrityStatus: string;
  actorUserId: string | null;
  note: string;
  createdAt: string;
}

export interface BackupResult {
  filename: string;
  buffer: Buffer;
  encrypted: boolean;
  sizeBytes: number;
}

export function encryptBackupBuffer(plain: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC_HEADER, salt, iv, tag, encrypted]);
}

export function decryptBackupBuffer(payload: Buffer, passphrase: string): Buffer {
  if (!isEncryptedBackup(payload)) {
    throw new Error('Backup buffer does not have the expected encrypted header.');
  }
  const offsetSalt = MAGIC_HEADER.length;
  const offsetIv = offsetSalt + SALT_LEN;
  const offsetTag = offsetIv + IV_LEN;
  const offsetData = offsetTag + TAG_LEN;

  const salt = payload.subarray(offsetSalt, offsetIv);
  const iv = payload.subarray(offsetIv, offsetTag);
  const tag = payload.subarray(offsetTag, offsetData);
  const ciphertext = payload.subarray(offsetData);

  const key = scryptSync(passphrase, salt, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function isEncryptedBackup(payload: Buffer): boolean {
  if (payload.length < MAGIC_HEADER.length + SALT_LEN + IV_LEN + TAG_LEN) return false;
  return payload.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER);
}

function formatBackupTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function escapeSqlLiteral(filePath: string): string {
  return filePath.replace(/'/g, "''");
}

export class BackupService {
  private readonly db: DatabaseSync;
  private readonly dbFilePath: string | null;
  private readonly backupsDir: string;

  constructor(db: DatabaseSync, dbFilePath: string | null, backupsDir: string) {
    this.db = db;
    this.dbFilePath = dbFilePath;
    this.backupsDir = backupsDir;
    if (!existsSync(this.backupsDir)) {
      mkdirSync(this.backupsDir, { recursive: true });
    }
  }

  public createHotBackup(options: { passphrase?: string; actorUserId?: string | null; action?: 'BACKUP' | 'AUTO_BACKUP'; note?: string } = {}): BackupResult {
    const tempFile = join(tmpdir(), `codegraph-backup-${randomUUID()}.sqlite`);
    try {
      this.db.exec(`VACUUM INTO '${escapeSqlLiteral(tempFile)}';`);
      const raw = readFileSync(tempFile);
      const encrypted = Boolean(options.passphrase && options.passphrase.length >= 6);
      const output = encrypted ? encryptBackupBuffer(raw, options.passphrase!) : raw;
      const ext = encrypted ? 'sqlite.cgbk' : 'sqlite';
      const filename = `codegraph-${formatBackupTimestamp()}.${ext}`;

      if (options.action === 'AUTO_BACKUP') {
        writeFileSync(join(this.backupsDir, filename), output);
      }

      this.recordLog({
        action: options.action ?? 'BACKUP',
        filename,
        fileSizeBytes: output.length,
        encrypted,
        integrityStatus: 'ok',
        actorUserId: options.actorUserId ?? null,
        note: options.note ?? (encrypted ? 'Encrypted hot backup' : 'Hot SQLite backup'),
      });

      return { filename, buffer: output, encrypted, sizeBytes: output.length };
    } finally {
      if (existsSync(tempFile)) {
        rmSync(tempFile, { force: true });
      }
    }
  }

  public verifyAndRestoreBackup(params: {
    payload: Buffer;
    passphrase?: string;
    actorUserId: string | null;
    filename?: string;
  }): { ok: true; autoBackupFilename: string; integrity: string; tableCount: number } {
    let rawSqlite = params.payload;
    if (isEncryptedBackup(params.payload)) {
      if (!params.passphrase) {
        throw new Error('Passphrase is required to restore an encrypted backup.');
      }
      rawSqlite = decryptBackupBuffer(params.payload, params.passphrase);
    }

    const tempCheckFile = join(tmpdir(), `codegraph-restore-${randomUUID()}.sqlite`);
    writeFileSync(tempCheckFile, rawSqlite);
    try {
      const candidateDb = new DatabaseSync(tempCheckFile);
      let integrity = 'unknown';
      let tableCount = 0;
      try {
        const res = candidateDb.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
        integrity = String(res?.integrity_check ?? 'failed');
        if (integrity !== 'ok') {
          throw new Error(`Backup integrity check failed: ${integrity}`);
        }
        const tablesRow = candidateDb
          .prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table'")
          .get() as { count?: number } | undefined;
        tableCount = Number(tablesRow?.count ?? 0);
        const hasUsers = candidateDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
          .get() as { name?: string } | undefined;
        if (!hasUsers?.name) {
          throw new Error('Backup schema is missing required auth tables.');
        }
      } finally {
        candidateDb.close();
      }

      const autoBackup = this.createHotBackup({
        actorUserId: params.actorUserId,
        action: 'AUTO_BACKUP',
        note: 'Automatic safety backup before restore',
      });

      if (this.dbFilePath && this.dbFilePath !== ':memory:') {
        copyFileSync(tempCheckFile, `${this.dbFilePath}.pending-restore`);
      }

      this.recordLog({
        action: 'RESTORE',
        filename: params.filename ?? 'uploaded-backup.sqlite',
        fileSizeBytes: params.payload.length,
        encrypted: isEncryptedBackup(params.payload),
        integrityStatus: integrity,
        actorUserId: params.actorUserId,
        note: `Verified (${tableCount} tables). Safety backup: ${autoBackup.filename}. Restart server to activate staged DB file.`,
      });

      return { ok: true, autoBackupFilename: autoBackup.filename, integrity, tableCount };
    } finally {
      if (existsSync(tempCheckFile)) {
        rmSync(tempCheckFile, { force: true });
      }
    }
  }

  public listLogs(limit = 50, offset = 0): { items: BackupLogEntry[]; total: number } {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));
    const countRow = this.db.prepare('SELECT COUNT(*) AS total FROM backup_log').get() as { total?: number } | undefined;
    const rows = this.db
      .prepare(
        `SELECT id, action, filename, file_size_bytes, encrypted, integrity_status,
                actor_user_id, note, created_at
         FROM backup_log ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(safeLimit, safeOffset) as Array<Record<string, unknown>>;

    return {
      items: rows.map((r) => ({
        id: String(r.id),
        action: String(r.action) as BackupLogEntry['action'],
        filename: String(r.filename),
        fileSizeBytes: Number(r.file_size_bytes ?? 0),
        encrypted: Number(r.encrypted) === 1,
        integrityStatus: String(r.integrity_status ?? 'ok'),
        actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
        note: String(r.note ?? ''),
        createdAt: String(r.created_at),
      })),
      total: Number(countRow?.total ?? 0),
    };
  }

  public getDatabaseSizeBytes(): number {
    if (!this.dbFilePath || this.dbFilePath === ':memory:' || !existsSync(this.dbFilePath)) return 0;
    return statSync(this.dbFilePath).size;
  }

  private recordLog(params: Omit<BackupLogEntry, 'id' | 'createdAt'>): void {
    this.db
      .prepare(
        `INSERT INTO backup_log (id, action, filename, file_size_bytes, encrypted, integrity_status, actor_user_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        params.action,
        params.filename,
        params.fileSizeBytes,
        params.encrypted ? 1 : 0,
        params.integrityStatus,
        params.actorUserId,
        params.note,
        new Date().toISOString(),
      );
  }
}

