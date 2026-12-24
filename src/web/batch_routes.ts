import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { buildBatchCompareMatrix, buildBatchMatrixCsv } from '../batch/batch_compare.ts';
import { createAndStartBatch, getBatchDetail, retryFailedBatchItems, validateBatchUrls } from '../batch/batch_runner.ts';
import type { WorkspaceManager } from '../intake/workspace_manager.ts';
import type { JobRunner } from '../jobs/job_runner.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { enumRule, stringRule, validateObject } from '../validation/validator.ts';

export interface BatchRouteDeps {
  db: DatabaseSync;
  jobs: JobRunner;
  workspaces: WorkspaceManager;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  requestId: string;
}

export async function handleBatchRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: BatchRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/batch')) return false;

  if (method === 'POST' && pathname === '/api/batch/validate') {
    requirePermission(deps.session, 'scans');
    const body = await deps.readJsonBody(req);
    const urls = Array.isArray(body.urls) ? body.urls.map((u) => String(u)) : [];
    deps.sendJson(res, 200, { items: validateBatchUrls(urls) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/batch') {
    requirePermission(deps.session, 'scans');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      name: stringRule({ required: false, max: 120, defaultValue: '' }),
      depth: enumRule(['latest', '100', 'full'] as const, { required: false, defaultValue: '100' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid input.', requestId: deps.requestId });
      return true;
    }
    const urls = Array.isArray(body.urls) ? body.urls.map((u) => String(u)) : [];
    try {
      const created = createAndStartBatch(
        { db: deps.db, jobs: deps.jobs, workspaces: deps.workspaces },
        { name: parsed.value.name, urls, depth: parsed.value.depth, createdBy: deps.session?.user.id ?? null },
      );
      deps.sendJson(res, 202, created);
    } catch (err) {
      deps.sendJson(res, 400, { code: 'BATCH_ERROR', message: err instanceof Error ? err.message : String(err), requestId: deps.requestId });
    }
    return true;
  }

  if (method === 'GET' && pathname === '/api/batch') {
    requirePermission(deps.session, 'findings');
    const rows = deps.db.prepare('SELECT id, name, job_id, depth, status, created_at, finished_at, summary_json FROM batches ORDER BY created_at DESC LIMIT 50').all() as Array<Record<string, unknown>>;
    deps.sendJson(res, 200, {
      items: rows.map((r) => {
        let summary = {};
        try { summary = JSON.parse(String(r.summary_json ?? '{}')); } catch { summary = {}; }
        return { ...r, summary };
      }),
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/batch/compare') {
    requirePermission(deps.session, 'findings');
    const scanIdsRaw = parsedUrl.searchParams.get('scanIds') ?? '';
    const batchId = parsedUrl.searchParams.get('batchId') ?? '';
    let scanIds = scanIdsRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (scanIds.length === 0 && batchId) {
      const rows = deps.db
        .prepare(`SELECT scan_id FROM batch_items WHERE batch_id = ? AND status = 'completed' AND scan_id IS NOT NULL ORDER BY id ASC`)
        .all(batchId) as Array<{ scan_id?: string }>;
      scanIds = rows.map((r) => String(r.scan_id ?? '')).filter(Boolean);
    }
    const matrix = buildBatchCompareMatrix(deps.db, scanIds);
    if (parsedUrl.searchParams.get('format') === 'csv') {
      const csv = buildBatchMatrixCsv(matrix);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="codegraph-batch-compare.csv"',
      });
      res.end(csv);
      return true;
    }
    deps.sendJson(res, 200, matrix);
    return true;
  }

  const cancelMatch = /^\/api\/batch\/([^/]+)\/cancel$/.exec(pathname);
  if (cancelMatch && method === 'POST') {
    requirePermission(deps.session, 'scans');
    const batchId = decodeURIComponent(cancelMatch[1]);
    const row = deps.db.prepare('SELECT job_id FROM batches WHERE id = ?').get(batchId) as { job_id?: string } | undefined;
    if (!row) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Batch not found.', requestId: deps.requestId });
      return true;
    }
    if (row.job_id) deps.jobs.cancel(row.job_id);
    deps.db.prepare(`UPDATE batches SET status = 'cancelled', finished_at = ? WHERE id = ?`).run(new Date().toISOString(), batchId);
    deps.sendJson(res, 200, { ok: true, batchId });
    return true;
  }

  const retryMatch = /^\/api\/batch\/([^/]+)\/retry$/.exec(pathname);
  if (retryMatch && method === 'POST') {
    requirePermission(deps.session, 'scans');
    const batchId = decodeURIComponent(retryMatch[1]);
    try {
      const out = retryFailedBatchItems({ db: deps.db, jobs: deps.jobs, workspaces: deps.workspaces }, batchId, deps.session?.user.id ?? null);
      deps.sendJson(res, 202, out);
    } catch (err) {
      deps.sendJson(res, 400, { code: 'BATCH_RETRY_ERROR', message: err instanceof Error ? err.message : String(err), requestId: deps.requestId });
    }
    return true;
  }

  const detailMatch = /^\/api\/batch\/([^/]+)$/.exec(pathname);
  if (detailMatch && method === 'GET') {
    requirePermission(deps.session, 'findings');
    const batchId = decodeURIComponent(detailMatch[1]);
    const detail = getBatchDetail(deps.db, batchId);
    if (!detail) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Batch not found.', requestId: deps.requestId });
      return true;
    }
    const items = (detail.items ?? []) as Array<{ status?: string; scan_id?: string }>;
    const completedIds = items.filter((i) => i.status === 'completed' && i.scan_id).map((i) => String(i.scan_id));
    const compare = completedIds.length >= 2 ? buildBatchCompareMatrix(deps.db, completedIds) : null;
    deps.sendJson(res, 200, { ...detail, compare });
    return true;
  }

  return false;
}

