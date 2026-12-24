import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { resolveAllowedFolderSource } from '../intake/folder_source.ts';
import { clonePublicGitRepo, validateBranchName, validateGitUrl, type CloneDepthOption } from '../intake/git_clone.ts';
import { writePastedFilesToWorkspace, type PastedFileInput } from '../intake/paste_source.ts';
import { parseZipMultipartUpload } from '../intake/upload_handler.ts';
import { loadIntakeSettings, type WorkspaceManager } from '../intake/workspace_manager.ts';
import { extractZipBufferToDir } from '../intake/zip_reader.ts';
import type { JobRunner } from '../jobs/job_runner.ts';
import { runScanPipeline } from '../scan/scan_pipeline.ts';
import type { AuditService } from '../security/audit_service.ts';
import { requirePermission, type ActiveSession } from '../security/session_middleware.ts';
import { arrayRule, enumRule, objectRule, parsePaginationParams, stringRule, validateObject } from '../validation/validator.ts';

export interface IntakeRouteDeps {
  db: DatabaseSync;
  jobs: JobRunner;
  workspaces: WorkspaceManager;
  audit: AuditService;
  session: ActiveSession | null;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  getIp: (req: IncomingMessage) => string;
  requestId: string;
}

function createSourceAndScan(
  db: DatabaseSync,
  params: {
    kind: 'git' | 'zip' | 'folder' | 'paste';
    origin: string;
    branch?: string;
    title: string;
    jobId: string | null;
    userId: string | null;
  },
): { sourceId: string; scanId: string } {
  const sourceId = `src-${randomUUID().slice(0, 10)}`;
  const scanId = `scan-${randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO sources (id, kind, origin, branch, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(sourceId, params.kind, params.origin, params.branch ?? '', params.userId, now);

  db.prepare(
    `INSERT INTO scans (id, source_id, job_id, title, status, created_by, created_at)
     VALUES (?, ?, ?, ?, 'queued', ?, ?)`,
  ).run(scanId, sourceId, params.jobId, params.title, params.userId, now);

  return { sourceId, scanId };
}

function splitIgnores(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function handleIntakeRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  parsedUrl: URL,
  deps: IntakeRouteDeps,
): Promise<boolean> {
  if (!pathname.startsWith('/api/intake/')) return false;

  if (method === 'GET' && pathname === '/api/intake/settings') {
    requirePermission(deps.session, 'home');
    deps.sendJson(res, 200, { settings: loadIntakeSettings(deps.db) });
    return true;
  }

  if (method === 'POST' && pathname === '/api/intake/git') {
    const active = requirePermission(deps.session, 'scans');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      url: stringRule({ min: 8, max: 400 }),
      branch: stringRule({ required: false, max: 120, defaultValue: '' }),
      depth: enumRule(['latest', '100', 'full'] as const, { required: false, defaultValue: 'latest' }),
      extraIgnores: stringRule({ required: false, max: 2000, defaultValue: '' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid request.', requestId: deps.requestId });
      return true;
    }

    const validatedUrl = validateGitUrl(parsed.value.url);
    const branch = validateBranchName(parsed.value.branch);
    const cfg = loadIntakeSettings(deps.db);
    const extraIgnores = splitIgnores(parsed.value.extraIgnores);

    let createdScanId = '';
    const job = deps.jobs.enqueue({
      kind: 'intake-git',
      title: `Scan ${validatedUrl.displayName}`,
      createdBy: active.user.id,
      meta: { kind: 'git', origin: validatedUrl.url, branch },
      handler: async (ctx) => {
        const ws = deps.workspaces.createWorkspace(createdScanId, 'repo');
        ctx.updateProgress({ stage: 'downloading', percent: 3, message: `Cloning ${validatedUrl.displayName}...` });
        await clonePublicGitRepo({
          url: validatedUrl.url,
          destDir: ws.targetDir,
          branch,
          depth: parsed.value.depth as CloneDepthOption,
          maxSizeBytes: cfg.maxCloneMb * 1024 * 1024,
          gitBinary: cfg.gitPathOverride || 'git',
          shouldCancel: () => ctx.isCancelled(),
          onProgress: (p) => {
            ctx.updateProgress({ stage: p.stage, percent: Math.max(3, Math.round(p.percent * 0.4)), message: p.message });
          },
        });
        return runScanPipeline({
          db: deps.db,
          scanId: createdScanId,
          targetDir: ws.targetDir,
          extraIgnores,
          maxFiles: cfg.maxFiles,
          maxFileBytes: cfg.maxFileBytes,
          ctx,
        });
      },
    });

    const ids = createSourceAndScan(deps.db, {
      kind: 'git',
      origin: validatedUrl.url,
      branch,
      title: validatedUrl.displayName,
      jobId: job.id,
      userId: active.user.id,
    });
    createdScanId = ids.scanId;

    deps.audit.record({
      eventType: 'SCAN_STARTED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'scan',
      targetId: ids.scanId,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Started Git scan for ${validatedUrl.displayName}.`,
    });

    deps.sendJson(res, 202, { scanId: ids.scanId, sourceId: ids.sourceId, job });
    return true;
  }

  if (method === 'POST' && pathname === '/api/intake/zip') {
    const active = requirePermission(deps.session, 'scans');
    const cfg = loadIntakeSettings(deps.db);
    const parsedUpload = await parseZipMultipartUpload(req, cfg.maxUploadMb * 1024 * 1024);
    if (!parsedUpload.file) {
      deps.sendJson(res, 400, { code: 'MISSING_FILE', message: 'Please select a .zip archive to upload.', requestId: deps.requestId });
      return true;
    }

    const zipName = parsedUpload.file.filename || 'upload.zip';
    const zipBuffer = parsedUpload.file.data;
    const extraIgnores = splitIgnores(parsedUpload.fields.extraIgnores);
    const scanId = `scan-${randomUUID().slice(0, 10)}`;
    const sourceId = `src-${randomUUID().slice(0, 10)}`;

    const job = deps.jobs.enqueue({
      kind: 'intake-zip',
      title: `Scan ${zipName}`,
      createdBy: active.user.id,
      meta: { kind: 'zip', origin: zipName },
      handler: async (ctx) => {
        const ws = deps.workspaces.createWorkspace(scanId, 'repo');
        ctx.updateProgress({ stage: 'downloading', percent: 5, message: `Extracting ${zipName}...` });
        extractZipBufferToDir(zipBuffer, ws.targetDir, {
          maxFiles: cfg.maxFiles,
          maxTotalBytes: cfg.maxCloneMb * 1024 * 1024,
          shouldCancel: () => ctx.isCancelled(),
          onProgress: (p) => {
            const pct = p.itemsTotal > 0 ? Math.min(35, Math.round((p.itemsDone / p.itemsTotal) * 30) + 5) : 15;
            ctx.updateProgress({ stage: 'downloading', percent: pct, itemsDone: p.itemsDone, itemsTotal: p.itemsTotal, message: `Extracted ${p.itemsDone} of ${p.itemsTotal}: ${p.currentPath}` });
          },
        });
        return runScanPipeline({
          db: deps.db,
          scanId,
          targetDir: ws.targetDir,
          extraIgnores,
          maxFiles: cfg.maxFiles,
          maxFileBytes: cfg.maxFileBytes,
          ctx,
        });
      },
    });

    const now = new Date().toISOString();
    deps.db.prepare(`INSERT INTO sources (id, kind, origin, branch, created_by, created_at) VALUES (?, 'zip', ?, '', ?, ?)`).run(sourceId, zipName, active.user.id, now);
    deps.db.prepare(`INSERT INTO scans (id, source_id, job_id, title, status, created_by, created_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)`).run(scanId, sourceId, job.id, zipName, active.user.id, now);

    deps.audit.record({
      eventType: 'SCAN_STARTED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'scan',
      targetId: scanId,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Started ZIP scan for ${zipName}.`,
    });

    deps.sendJson(res, 202, { scanId, sourceId, job });
    return true;
  }

  if (method === 'POST' && pathname === '/api/intake/folder') {
    const active = requirePermission(deps.session, 'scans');
    const body = await deps.readJsonBody(req);
    const parsed = validateObject(body, {
      path: stringRule({ min: 1, max: 500 }),
      name: stringRule({ required: false, max: 120, defaultValue: '' }),
      extraIgnores: stringRule({ required: false, max: 2000, defaultValue: '' }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Invalid folder path.', requestId: deps.requestId });
      return true;
    }

    const cfg = loadIntakeSettings(deps.db);
    const folder = resolveAllowedFolderSource(parsed.value.path, cfg.allowedRoots);
    const title = parsed.value.name || folder.displayName;
    const extraIgnores = splitIgnores(parsed.value.extraIgnores);
    const scanId = `scan-${randomUUID().slice(0, 10)}`;
    const sourceId = `src-${randomUUID().slice(0, 10)}`;

    const job = deps.jobs.enqueue({
      kind: 'intake-folder',
      title: `Scan ${title}`,
      createdBy: active.user.id,
      meta: { kind: 'folder', origin: folder.resolvedPath },
      handler: async (ctx) =>
        runScanPipeline({
          db: deps.db,
          scanId,
          targetDir: folder.resolvedPath,
          extraIgnores,
          maxFiles: cfg.maxFiles,
          maxFileBytes: cfg.maxFileBytes,
          ctx,
        }),
    });

    const now = new Date().toISOString();
    deps.db.prepare(`INSERT INTO sources (id, kind, origin, branch, created_by, created_at) VALUES (?, 'folder', ?, '', ?, ?)`).run(sourceId, folder.resolvedPath, active.user.id, now);
    deps.db.prepare(`INSERT INTO scans (id, source_id, job_id, title, status, created_by, created_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)`).run(scanId, sourceId, job.id, title, active.user.id, now);

    deps.audit.record({
      eventType: 'SCAN_STARTED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'scan',
      targetId: scanId,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Started folder scan for ${title}.`,
    });

    deps.sendJson(res, 202, { scanId, sourceId, job });
    return true;
  }

  if (method === 'POST' && pathname === '/api/intake/paste') {
    const active = requirePermission(deps.session, 'scans');
    const body = await deps.readJsonBody(req);
    const fileItemRule = objectRule<{ filename: string; content: string }>({
      filename: stringRule({ min: 1, max: 160 }),
      content: stringRule({ min: 1, max: 2 * 1024 * 1024, trim: false }),
    });
    const parsed = validateObject(body, {
      title: stringRule({ required: false, max: 120, defaultValue: 'Pasted Code' }),
      files: arrayRule(fileItemRule, { min: 1, max: 30 }),
    });
    if (!parsed.ok) {
      deps.sendJson(res, 400, { code: 'VALIDATION_ERROR', message: parsed.errors[0]?.message ?? 'Provide at least one code file.', requestId: deps.requestId });
      return true;
    }

    const cfg = loadIntakeSettings(deps.db);
    const scanId = `scan-${randomUUID().slice(0, 10)}`;
    const sourceId = `src-${randomUUID().slice(0, 10)}`;
    const filesInput = parsed.value.files as PastedFileInput[];

    const job = deps.jobs.enqueue({
      kind: 'intake-paste',
      title: `Scan ${parsed.value.title}`,
      createdBy: active.user.id,
      meta: { kind: 'paste', fileCount: filesInput.length },
      handler: async (ctx) => {
        const ws = deps.workspaces.createWorkspace(scanId, 'repo');
        writePastedFilesToWorkspace(ws.targetDir, filesInput);
        return runScanPipeline({
          db: deps.db,
          scanId,
          targetDir: ws.targetDir,
          maxFiles: cfg.maxFiles,
          maxFileBytes: cfg.maxFileBytes,
          ctx,
        });
      },
    });

    const now = new Date().toISOString();
    deps.db.prepare(`INSERT INTO sources (id, kind, origin, branch, created_by, created_at) VALUES (?, 'paste', ?, '', ?, ?)`).run(sourceId, `${filesInput.length} pasted file(s)`, active.user.id, now);
    deps.db.prepare(`INSERT INTO scans (id, source_id, job_id, title, status, created_by, created_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)`).run(scanId, sourceId, job.id, parsed.value.title, active.user.id, now);

    deps.sendJson(res, 202, { scanId, sourceId, job });
    return true;
  }

  if (method === 'GET' && pathname === '/api/intake/scans') {
    requirePermission(deps.session, 'home');
    const { limit, offset } = parsePaginationParams(parsedUrl.searchParams, 50, 200);
    const countRow = deps.db.prepare('SELECT COUNT(*) AS total FROM scans').get() as { total?: number } | undefined;
    const rows = deps.db
      .prepare(
        `SELECT s.id, s.source_id, s.job_id, s.title, s.status, s.started_at, s.finished_at,
                s.files_total, s.files_scanned, s.bytes_total, s.total_lines, s.comment_lines,
                s.error, s.created_at, src.kind AS source_kind, src.origin AS source_origin, src.branch
         FROM scans s
         JOIN sources src ON src.id = s.source_id
         ORDER BY s.created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(limit, offset) as Array<Record<string, unknown>>;

    deps.sendJson(res, 200, {
      items: rows.map((r) => ({
        id: String(r.id),
        sourceId: String(r.source_id),
        jobId: r.job_id ? String(r.job_id) : null,
        title: String(r.title ?? ''),
        status: String(r.status),
        sourceKind: String(r.source_kind),
        sourceOrigin: String(r.source_origin),
        branch: String(r.branch ?? ''),
        filesTotal: Number(r.files_total ?? 0),
        filesScanned: Number(r.files_scanned ?? 0),
        bytesTotal: Number(r.bytes_total ?? 0),
        totalLines: Number(r.total_lines ?? 0),
        commentLines: Number(r.comment_lines ?? 0),
        error: r.error ? String(r.error) : null,
        startedAt: r.started_at ? String(r.started_at) : null,
        finishedAt: r.finished_at ? String(r.finished_at) : null,
        createdAt: String(r.created_at),
      })),
      total: Number(countRow?.total ?? 0),
      limit,
      offset,
    });
    return true;
  }

  const scanDelMatch = /^\/api\/intake\/scans\/([^/]+)$/.exec(pathname);
  if (scanDelMatch && method === 'DELETE') {
    const active = requirePermission(deps.session, 'scans');
    const scanId = decodeURIComponent(scanDelMatch[1]);
    deps.workspaces.removeWorkspace(scanId);
    const del = deps.db.prepare('DELETE FROM scans WHERE id = ?').run(scanId);
    if (Number(del.changes ?? 0) === 0) {
      deps.sendJson(res, 404, { code: 'NOT_FOUND', message: 'Scan not found.', requestId: deps.requestId });
      return true;
    }
    deps.audit.record({
      eventType: 'SETTINGS_UPDATED',
      actorUserId: active.user.id,
      actorEmail: active.user.email,
      targetType: 'scan',
      targetId: scanId,
      ipAddress: deps.getIp(req),
      requestId: deps.requestId,
      summary: `Deleted scan ${scanId} and its workspace folder.`,
    });
    deps.sendJson(res, 200, { deleted: true, id: scanId });
    return true;
  }

  return false;
}

