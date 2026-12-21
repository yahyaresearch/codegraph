import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ScanJobRecord {
  id: string;
  kind: string;
  title: string;
  status: JobStatus;
  stage: string;
  percent: number;
  itemsDone: number;
  itemsTotal: number;
  speedItemsPerSec: number;
  etaSeconds: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  createdBy: string | null;
  result: Record<string, unknown> | null;
  meta: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface JobEventRecord {
  id: number;
  jobId: string;
  ts: string;
  stage: string;
  percent: number;
  message: string;
}

export interface JobContext {
  jobId: string;
  isCancelled: () => boolean;
  updateProgress: (update: {
    stage?: string;
    itemsDone?: number;
    itemsTotal?: number;
    percent?: number;
    message?: string;
  }) => void;
  logEvent: (stage: string, message: string) => void;
}

export type JobTaskHandler = (ctx: JobContext) => Promise<Record<string, unknown>>;

function mapJobRow(r: Record<string, unknown>): ScanJobRecord {
  let meta: Record<string, unknown> = {};
  let result: Record<string, unknown> | null = null;
  try {
    meta = JSON.parse(String(r.meta_json ?? '{}')) as Record<string, unknown>;
  } catch {
    meta = {};
  }
  if (r.result_json) {
    try {
      result = JSON.parse(String(r.result_json)) as Record<string, unknown>;
    } catch {
      result = null;
    }
  }

  return {
    id: String(r.id),
    kind: String(r.kind),
    title: String(r.title ?? ''),
    status: String(r.status) as JobStatus,
    stage: String(r.stage ?? 'queued'),
    percent: Number(r.percent ?? 0),
    itemsDone: Number(r.items_done ?? 0),
    itemsTotal: Number(r.items_total ?? 0),
    speedItemsPerSec: Number(r.speed_items_per_sec ?? 0),
    etaSeconds: r.eta_seconds === null || r.eta_seconds === undefined ? null : Number(r.eta_seconds),
    startedAt: r.started_at ? String(r.started_at) : null,
    finishedAt: r.finished_at ? String(r.finished_at) : null,
    error: r.error ? String(r.error) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    result,
    meta,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class JobRunner {
  private readonly db: DatabaseSync;
  private readonly concurrency: number;
  private readonly emitter = new EventEmitter();
  private readonly queue: Array<{ jobId: string; handler: JobTaskHandler }> = [];
  private readonly cancelledIds = new Set<string>();
  private readonly startedMs = new Map<string, number>();
  private activeWorkers = 0;

  constructor(db: DatabaseSync, concurrency = 2) {
    this.db = db;
    this.concurrency = Math.max(1, Math.min(2, concurrency));
    this.emitter.setMaxListeners(100);
  }

  public enqueue(params: {
    kind: string;
    title: string;
    createdBy: string | null;
    meta?: Record<string, unknown>;
    handler: JobTaskHandler;
  }): ScanJobRecord {
    const id = `job-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO scan_jobs (
           id, kind, title, status, stage, percent, items_done, items_total,
           created_by, meta_json, created_at, updated_at
         ) VALUES (?, ?, ?, 'queued', 'queued', 0, 0, 0, ?, ?, ?, ?)`,
      )
      .run(id, params.kind, params.title, params.createdBy, JSON.stringify(params.meta ?? {}), now, now);

    this.appendEvent(id, 'queued', 0, `Queued ${params.title}`);
    this.queue.push({ jobId: id, handler: params.handler });
    const record = this.getJob(id)!;
    this.emitter.emit(`job:${id}`, record);
    this.pumpQueue();
    return record;
  }

  public getJob(jobId: string): ScanJobRecord | null {
    const row = this.db.prepare('SELECT * FROM scan_jobs WHERE id = ?').get(jobId) as Record<string, unknown> | undefined;
    return row ? mapJobRow(row) : null;
  }

  public listJobs(limit = 50, offset = 0, status?: string): { items: ScanJobRecord[]; total: number; limit: number; offset: number } {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));
    const whereSql = status ? 'WHERE status = ?' : '';
    const args = status ? [status] : [];

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS total FROM scan_jobs ${whereSql}`)
      .get(...args) as { total?: number } | undefined;

    const rows = this.db
      .prepare(`SELECT * FROM scan_jobs ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...args, safeLimit, safeOffset) as Array<Record<string, unknown>>;

    return {
      items: rows.map(mapJobRow),
      total: Number(countRow?.total ?? 0),
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  public listEvents(jobId: string, limit = 100): JobEventRecord[] {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, job_id, ts, stage, percent, message
         FROM scan_job_events WHERE job_id = ? ORDER BY id ASC LIMIT ?`,
      )
      .all(jobId, safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      jobId: String(r.job_id),
      ts: String(r.ts),
      stage: String(r.stage),
      percent: Number(r.percent ?? 0),
      message: String(r.message ?? ''),
    }));
  }

  public cancelJob(jobId: string): ScanJobRecord | null {
    const job = this.getJob(jobId);
    if (!job) return null;
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }

    this.cancelledIds.add(jobId);
    const qIdx = this.queue.findIndex((q) => q.jobId === jobId);
    if (qIdx >= 0) {
      this.queue.splice(qIdx, 1);
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE scan_jobs SET status = 'cancelled', stage = 'cancelled',
           finished_at = ?, updated_at = ?, eta_seconds = NULL
         WHERE id = ?`,
      )
      .run(now, now, jobId);

    this.appendEvent(jobId, 'cancelled', job.percent, 'Job cancelled by user.');
    const updated = this.getJob(jobId)!;
    this.emitter.emit(`job:${jobId}`, updated);
    return updated;
  }

  public subscribe(jobId: string, listener: (job: ScanJobRecord) => void): () => void {
    const eventName = `job:${jobId}`;
    this.emitter.on(eventName, listener);
    return () => this.emitter.off(eventName, listener);
  }

  private pumpQueue(): void {
    while (this.activeWorkers < this.concurrency && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (this.cancelledIds.has(next.jobId)) {
        this.cancelledIds.delete(next.jobId);
        continue;
      }
      this.activeWorkers += 1;
      void this.runTask(next.jobId, next.handler).finally(() => {
        this.activeWorkers -= 1;
        this.pumpQueue();
      });
    }
  }

  private async runTask(jobId: string, handler: JobTaskHandler): Promise<void> {
    const now = new Date().toISOString();
    this.startedMs.set(jobId, Date.now());
    this.db
      .prepare(`UPDATE scan_jobs SET status = 'running', stage = 'starting', started_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, jobId);
    this.appendEvent(jobId, 'starting', 1, 'Starting scan job...');

    const ctx: JobContext = {
      jobId,
      isCancelled: () => this.cancelledIds.has(jobId),
      updateProgress: (u) => this.applyProgress(jobId, u),
      logEvent: (stage, message) => {
        const cur = this.getJob(jobId);
        this.appendEvent(jobId, stage, cur?.percent ?? 0, message);
      },
    };

    try {
      const result = await handler(ctx);
      if (this.cancelledIds.has(jobId)) {
        this.cancelledIds.delete(jobId);
        return;
      }
      const doneAt = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE scan_jobs SET status = 'completed', stage = 'completed', percent = 100,
             eta_seconds = 0, result_json = ?, finished_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(result), doneAt, doneAt, jobId);
      this.appendEvent(jobId, 'completed', 100, 'Scan completed successfully.');
      const done = this.getJob(jobId);
      if (done) this.emitter.emit(`job:${jobId}`, done);
    } catch (err) {
      if (this.cancelledIds.has(jobId)) {
        this.cancelledIds.delete(jobId);
        return;
      }
      const failedAt = new Date().toISOString();
      const message = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(
          `UPDATE scan_jobs SET status = 'failed', stage = 'failed', error = ?,
             eta_seconds = NULL, finished_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(message.slice(0, 500), failedAt, failedAt, jobId);
      this.appendEvent(jobId, 'failed', this.getJob(jobId)?.percent ?? 0, message.slice(0, 300));
      const failed = this.getJob(jobId);
      if (failed) this.emitter.emit(`job:${jobId}`, failed);
    } finally {
      this.startedMs.delete(jobId);
    }
  }

  private applyProgress(
    jobId: string,
    update: { stage?: string; itemsDone?: number; itemsTotal?: number; percent?: number; message?: string },
  ): void {
    const current = this.getJob(jobId);
    if (!current || current.status === 'cancelled') return;

    const itemsDone = update.itemsDone !== undefined ? Math.max(0, Math.trunc(update.itemsDone)) : current.itemsDone;
    const itemsTotal = update.itemsTotal !== undefined ? Math.max(0, Math.trunc(update.itemsTotal)) : current.itemsTotal;
    const stage = update.stage ?? current.stage;

    let percent = current.percent;
    if (update.percent !== undefined) {
      percent = Math.max(0, Math.min(99, Math.round(update.percent)));
    } else if (itemsTotal > 0) {
      percent = Math.max(0, Math.min(99, Math.round((itemsDone / itemsTotal) * 100)));
    }

    const elapsedSec = Math.max(0.1, (Date.now() - (this.startedMs.get(jobId) ?? Date.now())) / 1000);
    const speed = itemsDone > 0 ? Number((itemsDone / elapsedSec).toFixed(2)) : 0;
    const remaining = itemsTotal > itemsDone ? itemsTotal - itemsDone : 0;
    const etaSeconds = speed > 0 && remaining > 0 ? Math.max(1, Math.ceil(remaining / speed)) : null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE scan_jobs SET stage = ?, percent = ?, items_done = ?, items_total = ?,
           speed_items_per_sec = ?, eta_seconds = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(stage, percent, itemsDone, itemsTotal, speed, etaSeconds, now, jobId);

    if (update.message) {
      this.appendEvent(jobId, stage, percent, update.message);
    }

    const next = this.getJob(jobId);
    if (next) this.emitter.emit(`job:${jobId}`, next);
  }

  private appendEvent(jobId: string, stage: string, percent: number, message: string): void {
    try {
      this.db
        .prepare('INSERT INTO scan_job_events (job_id, ts, stage, percent, message) VALUES (?, ?, ?, ?, ?)')
        .run(jobId, new Date().toISOString(), stage, percent, message.slice(0, 400));
    } catch {
      // Never break scan execution if an event log write fails.
    }
  }
}

