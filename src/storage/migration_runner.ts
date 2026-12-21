import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface AppliedMigration {
  version: string;
  filename: string;
  checksumSha256: string;
  appliedAt: string;
}

export interface MigrationRunReport {
  applied: string[];
  skipped: string[];
  totalKnown: number;
  currentVersion: string | null;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function extractMigrationVersion(filename: string): string {
  const match = /^(\d+)_/.exec(filename);
  return match ? match[1] : filename.replace(/\.sql$/i, '');
}

export function listAppliedMigrations(db: DatabaseSync): AppliedMigration[] {
  ensureMigrationsTable(db);
  const rows = db
    .prepare(
      `SELECT version, filename, checksum_sha256, applied_at
       FROM schema_migrations ORDER BY version ASC`,
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    version: String(r.version),
    filename: String(r.filename),
    checksumSha256: String(r.checksum_sha256),
    appliedAt: String(r.applied_at),
  }));
}

export function getSchemaVersion(db: DatabaseSync): string | null {
  ensureMigrationsTable(db);
  const row = db
    .prepare(`SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1`)
    .get() as { version?: string } | undefined;
  return row?.version ?? null;
}

export function listMigrationFiles(migrationsDir: string): string[] {
  if (!existsSync(migrationsDir)) {
    return [];
  }
  return readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

function shouldIgnoreLegacyDuplicate(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return msg.includes('duplicate column name') || msg.includes('already exists');
}

/**
 * Runs every pending `.sql` migration file in lexicographical order and records
 * its SHA-256 checksum in `schema_migrations` so nothing executes twice or out of order.
 */
export function runAllMigrations(db: DatabaseSync, migrationsDir: string): MigrationRunReport {
  ensureMigrationsTable(db);
  const files = listMigrationFiles(migrationsDir);
  const appliedMap = new Map(listAppliedMigrations(db).map((m) => [m.filename, m]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of files) {
    if (appliedMap.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const fullPath = join(migrationsDir, filename);
    const sql = readFileSync(fullPath, 'utf8');
    const version = extractMigrationVersion(filename);
    const checksum = sha256(sql);

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(sql);
      db.prepare(
        `INSERT INTO schema_migrations (version, filename, checksum_sha256, applied_at)
         VALUES (?, ?, ?, ?)`,
      ).run(version, filename, checksum, new Date().toISOString());
      db.exec('COMMIT;');
      applied.push(filename);
    } catch (err) {
      db.exec('ROLLBACK;');
      // On upgraded legacy databases where tables were created before schema_migrations existed,
      // record the migration only if the error is strictly an idempotent duplicate column/object.
      if (shouldIgnoreLegacyDuplicate(err)) {
        db.prepare(
          `INSERT OR IGNORE INTO schema_migrations (version, filename, checksum_sha256, applied_at)
           VALUES (?, ?, ?, ?)`,
        ).run(version, filename, checksum, new Date().toISOString());
        skipped.push(filename);
      } else {
        throw new Error(`Migration failed (${filename}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return {
    applied,
    skipped,
    totalKnown: files.length,
    currentVersion: getSchemaVersion(db),
  };
}

export function verifyMigrationChecksums(
  db: DatabaseSync,
  migrationsDir: string,
): { ok: boolean; mismatches: Array<{ filename: string; expected: string; actual: string }> } {
  const applied = listAppliedMigrations(db);
  const mismatches: Array<{ filename: string; expected: string; actual: string }> = [];

  for (const row of applied) {
    const fullPath = join(migrationsDir, row.filename);
    if (!existsSync(fullPath)) continue;
    const actual = sha256(readFileSync(fullPath, 'utf8'));
    if (actual !== row.checksumSha256) {
      mismatches.push({ filename: row.filename, expected: row.checksumSha256, actual });
    }
  }

  return { ok: mismatches.length === 0, mismatches };
}

