import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, normalize, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export interface IntakeSettings {
  maxCloneMb: number;
  maxUploadMb: number;
  maxFiles: number;
  maxFileBytes: number;
  retentionCount: number;
  allowedRoots: string[];
  gitPathOverride: string;
}

export const DEFAULT_INTAKE_SETTINGS: IntakeSettings = {
  maxCloneMb: 250,
  maxUploadMb: 100,
  maxFiles: 15000,
  maxFileBytes: 2 * 1024 * 1024,
  retentionCount: 25,
  allowedRoots: [],
  gitPathOverride: '',
};

export function loadIntakeSettings(db: DatabaseSync): IntakeSettings {
  try {
    const row = db.prepare('SELECT * FROM intake_settings WHERE id = ?').get('default') as Record<string, unknown> | undefined;
    if (!row) return { ...DEFAULT_INTAKE_SETTINGS };
    let allowedRoots: string[] = [];
    try {
      const parsed = JSON.parse(String(row.allowed_roots_json ?? '[]'));
      if (Array.isArray(parsed)) allowedRoots = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    } catch {
      allowedRoots = [];
    }
    return {
      maxCloneMb: Math.max(10, Math.min(2048, Number(row.max_clone_mb ?? 250))),
      maxUploadMb: Math.max(5, Math.min(500, Number(row.max_upload_mb ?? 100))),
      maxFiles: Math.max(100, Math.min(100000, Number(row.max_files ?? 15000))),
      maxFileBytes: Math.max(64 * 1024, Math.min(20 * 1024 * 1024, Number(row.max_file_bytes ?? 2 * 1024 * 1024))),
      retentionCount: Math.max(1, Math.min(500, Number(row.retention_count ?? 25))),
      allowedRoots,
      gitPathOverride: String(row.git_path_override ?? '').trim(),
    };
  } catch {
    return { ...DEFAULT_INTAKE_SETTINGS };
  }
}

export function sanitizeWorkspaceId(rawId: string): string {
  const clean = rawId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean || clean.length > 80) {
    throw new Error('Invalid workspace identifier.');
  }
  return clean;
}

export function safeJoinUnder(baseDir: string, relativePath: string): string {
  const resolvedBase = resolve(baseDir);
  const candidate = resolve(normalize(join(resolvedBase, relativePath)));
  const prefix = resolvedBase.endsWith(sep) ? resolvedBase : `${resolvedBase}${sep}`;
  if (candidate !== resolvedBase && !candidate.startsWith(prefix)) {
    throw new Error(`Path escapes allowed workspace directory: ${relativePath}`);
  }
  return candidate;
}

export function computeDirectorySizeBytes(targetDir: string): number {
  if (!existsSync(targetDir)) return 0;
  let total = 0;
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        try {
          total += statSync(full).size;
        } catch {
          // Skip files removed during walk.
        }
      }
    }
  };
  walk(targetDir);
  return total;
}

export class WorkspaceManager {
  public readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = resolve(baseDir);
    if (!existsSync(this.baseDir)) {
      mkdirSync(this.baseDir, { recursive: true });
    }
  }

  public getWorkspacePath(scanId: string): string {
    return safeJoinUnder(this.baseDir, sanitizeWorkspaceId(scanId));
  }

  public createWorkspace(scanId: string, subDir = 'repo'): { rootDir: string; targetDir: string } {
    const rootDir = this.getWorkspacePath(scanId);
    const targetDir = safeJoinUnder(rootDir, subDir);
    mkdirSync(targetDir, { recursive: true });
    return { rootDir, targetDir };
  }

  public removeWorkspace(scanId: string): boolean {
    try {
      const rootDir = this.getWorkspacePath(scanId);
      if (!existsSync(rootDir)) return false;
      rmSync(rootDir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }

  public getWorkspaceSizeBytes(scanId: string): number {
    return computeDirectorySizeBytes(this.getWorkspacePath(scanId));
  }

  public getTotalDiskUsageBytes(): number {
    return computeDirectorySizeBytes(this.baseDir);
  }

  public listWorkspaceIds(): string[] {
    if (!existsSync(this.baseDir)) return [];
    return readdirSync(this.baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  }

  public enforceRetention(db: DatabaseSync, keepLastN: number): { removedScans: string[]; removedDirs: number } {
    const limit = Math.max(1, Math.trunc(keepLastN));
    const rows = db
      .prepare('SELECT id FROM scans ORDER BY created_at DESC LIMIT 1000 OFFSET ?')
      .all(limit) as Array<{ id?: string }>;

    const removedScans: string[] = [];
    let removedDirs = 0;
    for (const r of rows) {
      if (!r.id) continue;
      if (this.removeWorkspace(r.id)) removedDirs += 1;
      db.prepare('DELETE FROM scans WHERE id = ?').run(r.id);
      removedScans.push(r.id);
    }
    return { removedScans, removedDirs };
  }
}

