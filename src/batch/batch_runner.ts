import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { cloneGitRepository, validateGitUrl, type CloneDepthOption } from '../intake/git_clone.ts';
import type { WorkspaceManager } from '../intake/workspace_manager.ts';
import type { JobRunner } from '../jobs/job_runner.ts';
import { runScanPipeline } from '../scan/scan_pipeline.ts';

export interface CreateBatchInput {
  name?: string;
  urls: string[];
  depth?: CloneDepthOption;
  createdBy?: string | null;
}

export interface BatchUrlValidation {
  url: string;
  valid: boolean;
  displayName: string;
  error: string | null;
}

export function validateBatchUrls(rawUrls: string[]): BatchUrlValidation[] {
  const seen = new Set<string>();
  const results: BatchUrlValidation[] = [];
  for (const raw of rawUrls) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = validateGitUrl(trimmed);
      if (seen.has(parsed.url)) {
        results.push({ url: trimmed, valid: false, displayName: parsed.displayName, error: 'Duplicate URL in batch.' });
        continue;
      }
      seen.add(parsed.url);
      results.push({ url: parsed.url, valid: true, displayName: parsed.displayName, error: null });
    } catch (err) {
      results.push({ url: trimmed, valid: false, displayName: '', error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

export interface BatchRunnerDeps {
  db: DatabaseSync;
  jobs: JobRunner;
  workspaces: WorkspaceManager;
}

export function createAndStartBatch(deps: BatchRunnerDeps, input: CreateBatchInput): { batchId: string; jobId: string; itemCount: number } {
  const validated = validateBatchUrls(input.urls);
  const validItems = validated.filter((v) => v.valid);
  if (validItems.length < 2 || validItems.length > 10) {
    throw new Error('Provide between 2 and 10 valid unique repository URLs.');
  }
  const invalid = validated.find((v) => !v.valid);
  if (invalid) {
    throw new Error(`Invalid URL "${invalid.url}": ${invalid.error}`);
  }

  const batchId = `bat_${randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const depth: CloneDepthOption = input.depth === 'latest' || input.depth === 'full' ? input.depth : '100';
  const batchName = (input.name ?? '').trim() || `Batch (${validItems.length} repos)`;

  deps.db.exec('BEGIN IMMEDIATE;');
  try {
    deps.db
      .prepare('INSERT INTO batches (id, name, depth, created_by, created_at, status) VALUES (?, ?, ?, ?, ?, ?)')
      .run(batchId, batchName, depth, input.createdBy ?? null, nowIso, 'queued');

    const insItem = deps.db.prepare(
      'INSERT INTO batch_items (batch_id, url, display_name, status, percent) VALUES (?, ?, ?, ?, 0)',
    );
    for (const item of validItems) {
      insItem.run(batchId, item.url, item.displayName, 'queued');
    }
    deps.db.exec('COMMIT;');
  } catch (err) {
    deps.db.exec('ROLLBACK;');
    throw err;
  }

  const jobId = enqueueBatchExecution(deps, batchId, input.createdBy ?? null);
  deps.db.prepare('UPDATE batches SET job_id = ? WHERE id = ?').run(jobId, batchId);
  return { batchId, jobId, itemCount: validItems.length };
}

export function retryFailedBatchItems(deps: BatchRunnerDeps, batchId: string, createdBy?: string | null): { jobId: string; retried: number } {
  const row = deps.db.prepare('SELECT id FROM batches WHERE id = ?').get(batchId) as { id?: string } | undefined;
  if (!row) throw new Error('Batch not found.');

  const failed = deps.db
    .prepare(`SELECT COUNT(*) AS c FROM batch_items WHERE batch_id = ? AND status IN ('failed', 'cancelled')`)
    .get(batchId) as { c?: number };
  const retried = Number(failed?.c ?? 0);
  if (retried === 0) throw new Error('No failed items to retry.');

  deps.db
    .prepare(`UPDATE batch_items SET status = 'queued', percent = 0, error = NULL WHERE batch_id = ? AND status IN ('failed', 'cancelled')`)
    .run(batchId);
  deps.db.prepare(`UPDATE batches SET status = 'queued', finished_at = NULL WHERE id = ?`).run(batchId);

  const jobId = enqueueBatchExecution(deps, batchId, createdBy ?? null);
  deps.db.prepare('UPDATE batches SET job_id = ? WHERE id = ?').run(jobId, batchId);
  return { jobId, retried };
}

function enqueueBatchExecution(deps: BatchRunnerDeps, batchId: string, createdBy: string | null): string {
  const batchRow = deps.db.prepare('SELECT name, depth FROM batches WHERE id = ?').get(batchId) as { name: string; depth: CloneDepthOption };

  const job = deps.jobs.enqueue({
    kind: 'batch-scan',
    title: batchRow.name,
    createdBy,
    meta: { batchId },
    handler: async (ctx) => {
      deps.db.prepare(`UPDATE batches SET status = 'running' WHERE id = ?`).run(batchId);
      const items = deps.db
        .prepare(`SELECT id, url, display_name, status FROM batch_items WHERE batch_id = ? ORDER BY id ASC`)
        .all(batchId) as Array<{ id: number; url: string; display_name: string; status: string }>;

      const totalItems = items.length || 1;
      let completedCount = 0;
      let failedCount = 0;

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.status === 'completed') {
          completedCount += 1;
          continue;
        }
        if (ctx.isCancelled()) {
          deps.db
            .prepare(`UPDATE batch_items SET status = 'cancelled', error = 'Batch cancelled.' WHERE batch_id = ? AND status = 'queued'`)
            .run(batchId);
          deps.db.prepare(`UPDATE batches SET status = 'cancelled', finished_at = ? WHERE id = ?`).run(new Date().toISOString(), batchId);
          throw new Error('Batch cancelled by user.');
        }

        const scanId = `scn_${randomUUID().slice(0, 12)}`;
        const sourceId = `src_${randomUUID().slice(0, 12)}`;
        const nowIso = new Date().toISOString();
        deps.db
          .prepare(`UPDATE batch_items SET status = 'running', scan_id = ?, percent = 2, started_at = ?, error = NULL WHERE id = ?`)
          .run(scanId, nowIso, item.id);

        try {
          deps.db
            .prepare(`INSERT INTO sources (id, kind, origin, branch, created_by, created_at) VALUES (?, 'git', ?, '', ?, ?)`)
            .run(sourceId, item.url, createdBy, nowIso);
          deps.db
            .prepare(`INSERT INTO scans (id, source_id, title, status, created_at) VALUES (?, ?, ?, 'queued', ?)`)
            .run(scanId, sourceId, item.display_name || item.url, nowIso);

          const wsPath = deps.workspaces.createWorkspace(scanId);
          const repoDir = `${wsPath}/repo`;

          await cloneGitRepository({
            url: item.url,
            destDir: repoDir,
            depth: batchRow.depth,
            shouldCancel: () => ctx.isCancelled(),
            onProgress: (p) => {
              const itemPct = Math.round(p.percent * 0.3);
              const overall = Math.round(((i + itemPct / 100) / totalItems) * 100);
              deps.db.prepare('UPDATE batch_items SET percent = ? WHERE id = ?').run(itemPct, item.id);
              ctx.updateProgress({
                stage: 'batch',
                itemsDone: i,
                itemsTotal: totalItems,
                percent: overall,
                message: `[${i + 1}/${totalItems}] ${item.display_name}: ${p.message}`,
              });
            },
          });

          const childCtx = {
            jobId: ctx.jobId,
            isCancelled: () => ctx.isCancelled(),
            logEvent: (stage: string, msg: string) => ctx.logEvent(stage, `[${item.display_name}] ${msg}`),
            updateProgress: (u: { stage?: string; percent?: number; message?: string }) => {
              const subPct = Math.max(0, Math.min(100, u.percent ?? 0));
              const itemPct = Math.round(30 + subPct * 0.7);
              const overall = Math.round(((i + itemPct / 100) / totalItems) * 100);
              deps.db.prepare('UPDATE batch_items SET percent = ? WHERE id = ?').run(itemPct, item.id);
              ctx.updateProgress({
                stage: u.stage ?? 'batch',
                itemsDone: i,
                itemsTotal: totalItems,
                percent: overall,
                message: `[${i + 1}/${totalItems}] ${item.display_name}: ${u.message ?? ''}`,
              });
            },
          };

          await runScanPipeline({
            db: deps.db,
            scanId,
            targetDir: repoDir,
            ctx: childCtx,
          });

          deps.db
            .prepare(`UPDATE batch_items SET status = 'completed', percent = 100, finished_at = ? WHERE id = ?`)
            .run(new Date().toISOString(), item.id);
          completedCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          deps.db
            .prepare(`UPDATE batch_items SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`)
            .run(msg.slice(0, 400), new Date().toISOString(), item.id);
          deps.db
            .prepare(`UPDATE scans SET status = 'failed', error = ?, finished_at = ? WHERE id = ?`)
            .run(msg.slice(0, 400), new Date().toISOString(), scanId);
          failedCount += 1;
        }
      }

      const finalStatus = failedCount === 0 ? 'completed' : completedCount === 0 ? 'failed' : 'partial';
      deps.db
        .prepare('UPDATE batches SET status = ?, finished_at = ?, summary_json = ? WHERE id = ?')
        .run(finalStatus, new Date().toISOString(), JSON.stringify({ totalItems, completedCount, failedCount }), batchId);

      return { batchId, status: finalStatus, totalItems, completedCount, failedCount };
    },
  });
  return job.id;
}

export function getBatchDetail(db: DatabaseSync, batchId: string): Record<string, unknown> | null {
  const batch = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Record<string, unknown> | undefined;
  if (!batch) return null;
  const items = db.prepare('SELECT * FROM batch_items WHERE batch_id = ? ORDER BY id ASC').all(batchId);
  let summary: Record<string, unknown> = {};
  try { summary = JSON.parse(String(batch.summary_json ?? '{}')); } catch { summary = {}; }
  return {
    id: String(batch.id),
    name: String(batch.name),
    jobId: batch.job_id ? String(batch.job_id) : null,
    depth: String(batch.depth),
    status: String(batch.status),
    createdAt: String(batch.created_at),
    finishedAt: batch.finished_at ? String(batch.finished_at) : null,
    summary,
    items,
  };
}
