import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';

const execFileAsync = promisify(execFile);

export type RepoSourceType = 'github' | 'local' | 'paste';
export type RepoStatus = 'ready' | 'scanning' | 'error';
export type ScanFrequency = 'manual' | 'daily' | 'weekly';

export interface ConnectedRepo {
  id: string;
  name: string;
  source_type: RepoSourceType;
  source_url: string;
  local_path: string;
  branch: string;
  last_run_id: string | null;
  last_grade: string;
  last_score: number;
  status: RepoStatus;
  error_message: string;
  created_at: string;
  updated_at: string;
}

export interface ScanSchedule {
  id: string;
  repo_id: string;
  frequency: ScanFrequency;
  enabled: boolean;
  last_scan_at: string | null;
  next_scan_at: string | null;
  notify_on_drop: boolean;
  created_at: string;
  updated_at: string;
}

export interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  normalizedUrl: string;
  cloneUrl: string;
}

const GITHUB_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

export function parseGitHubUrl(rawUrl: string): ParsedGitHubUrl {
  const trimmed = rawUrl.trim();
  const match = GITHUB_URL_RE.exec(trimmed);
  if (!match) {
    throw new Error('Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repo).');
  }
  const owner = match[1];
  const repo = match[2];
  if (!owner || !repo || owner.includes('..') || repo.includes('..')) {
    throw new Error('Invalid GitHub owner or repository name.');
  }
  return {
    owner,
    repo,
    normalizedUrl: `https://github.com/${owner}/${repo}`,
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
  };
}

export function validateLocalDirectory(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('Please enter a local folder path.');
  }
  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Folder does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a folder: ${resolved}`);
  }
  return resolved;
}

export async function cloneGitHubRepoToTemp(
  cloneUrl: string,
  branch?: string,
): Promise<{ tempDir: string; cleanup: () => void }> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-gh-'));
  const cleanup = () => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on temp directories
    }
  };

  const args = ['clone', '--depth', '1'];
  if (branch && branch.trim() && /^[A-Za-z0-9_./-]+$/.test(branch.trim())) {
    args.push('--branch', branch.trim());
  }
  args.push(cloneUrl, tempDir);

  try {
    await execFileAsync('git', args, { timeout: 60_000 });
    return { tempDir, cleanup };
  } catch (err) {
    cleanup();
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not clone GitHub repository: ${message}`);
  }
}

export class RepoConnectorService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  registerRepo(input: {
    name: string;
    sourceType: RepoSourceType;
    sourceUrl?: string;
    localPath?: string;
    branch?: string;
  }): ConnectedRepo {
    const now = new Date().toISOString();
    const id = randomUUID();
    const branch = (input.branch ?? 'main').trim() || 'main';
    const sourceUrl = (input.sourceUrl ?? '').trim();
    const localPath = (input.localPath ?? '').trim();

    this.db
      .prepare(
        `INSERT INTO connected_repos (
          id, name, source_type, source_url, local_path, branch,
          last_run_id, last_grade, last_score, status, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'N/A', 0, 'ready', '', ?, ?)`,
      )
      .run(id, input.name.trim(), input.sourceType, sourceUrl, localPath, branch, now, now);

    return this.getRepoById(id)!;
  }

  listRepos(limit = 50): ConnectedRepo[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, source_type, source_url, local_path, branch,
                last_run_id, last_grade, last_score, status, error_message, created_at, updated_at
         FROM connected_repos
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapRepoRow(r));
  }

  getRepoById(id: string): ConnectedRepo | null {
    const r = this.db
      .prepare(
        `SELECT id, name, source_type, source_url, local_path, branch,
                last_run_id, last_grade, last_score, status, error_message, created_at, updated_at
         FROM connected_repos WHERE id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapRepoRow(r) : null;
  }

  updateRepoStatus(id: string, status: RepoStatus, errorMessage = ''): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE connected_repos SET status = ?, error_message = ?, updated_at = ? WHERE id = ?')
      .run(status, errorMessage, now, id);
  }

  deleteRepo(id: string): boolean {
    const res = this.db.prepare('DELETE FROM connected_repos WHERE id = ?').run(id);
    return res.changes > 0;
  }

  upsertSchedule(repoId: string, frequency: ScanFrequency, enabled = true, notifyOnDrop = true): ScanSchedule {
    const now = new Date().toISOString();
    const existing = this.getScheduleForRepo(repoId);
    if (existing) {
      this.db
        .prepare(
          `UPDATE scan_schedules
           SET frequency = ?, enabled = ?, notify_on_drop = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(frequency, enabled ? 1 : 0, notifyOnDrop ? 1 : 0, now, existing.id);
      return this.getScheduleForRepo(repoId)!;
    }

    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO scan_schedules (
          id, repo_id, frequency, enabled, last_scan_at, next_scan_at, notify_on_drop, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
      )
      .run(id, repoId, frequency, enabled ? 1 : 0, notifyOnDrop ? 1 : 0, now, now);

    return this.getScheduleForRepo(repoId)!;
  }

  getScheduleForRepo(repoId: string): ScanSchedule | null {
    const r = this.db
      .prepare(
        `SELECT id, repo_id, frequency, enabled, last_scan_at, next_scan_at, notify_on_drop, created_at, updated_at
         FROM scan_schedules WHERE repo_id = ?`,
      )
      .get(repoId) as Record<string, unknown> | undefined;
    if (!r) return null;

    return {
      id: String(r.id),
      repo_id: String(r.repo_id),
      frequency: String(r.frequency) as ScanFrequency,
      enabled: Number(r.enabled) === 1,
      last_scan_at: r.last_scan_at ? String(r.last_scan_at) : null,
      next_scan_at: r.next_scan_at ? String(r.next_scan_at) : null,
      notify_on_drop: Number(r.notify_on_drop) === 1,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    };
  }

  private mapRepoRow(r: Record<string, unknown>): ConnectedRepo {
    return {
      id: String(r.id),
      name: String(r.name),
      source_type: String(r.source_type) as RepoSourceType,
      source_url: String(r.source_url ?? ''),
      local_path: String(r.local_path ?? ''),
      branch: String(r.branch ?? 'main'),
      last_run_id: r.last_run_id ? String(r.last_run_id) : null,
      last_grade: String(r.last_grade ?? 'N/A'),
      last_score: Number(r.last_score ?? 0),
      status: String(r.status ?? 'ready') as RepoStatus,
      error_message: String(r.error_message ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    };
  }
}
