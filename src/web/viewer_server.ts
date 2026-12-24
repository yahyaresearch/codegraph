import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { CodeGraphAnalyzer } from '../graph.ts';
import { JobRunner } from '../jobs/job_runner.ts';
import { WorkspaceManager } from '../intake/workspace_manager.ts';
import { createLogger, type StructuredLogger } from '../logging/logger.ts';
import { buildProjectHealthSummary } from '../metrics.ts';
import { MultiStageCompilerPipeline } from '../pipeline/compiler_pipeline.ts';
import { CrudEntityService } from '../query/crud_entities.ts';
import { computeBlastRadius, computeTopologicalBuildOrder } from '../query/impact_analyzer.ts';
import { RuleRegistry } from '../rules/rule_registry.ts';
import { buildSarifReport, validateSarifLog } from '../rules/sarif_exporter.ts';
import { collectWorkspaceSourceFiles } from '../scanner.ts';
import { AuditService } from '../security/audit_service.ts';
import { AuthError, AuthService, type RoutePermissionGroup } from '../security/auth_service.ts';
import { requirePermission, SessionService } from '../security/session_middleware.ts';
import { SnapshotStorage } from '../storage.ts';
import { BackupService } from '../storage/backup_service.ts';
import type { ExtendedRuleSeverity, LayerBoundaryRule, RuleCategory, RuleEngineThresholds } from '../types.ts';
import { parsePaginationParams } from '../validation/validator.ts';
import { handleAnalysisRoutes } from './analysis_routes.ts';
import { handleAuthRoutes } from './auth_routes.ts';
import { handleBackupRoutes } from './backup_routes.ts';
import { handleBatchRoutes } from './batch_routes.ts';
import { handleCrudRoutes } from './crud_routes.ts';
import { handleEasyExtendedRoutes } from './easy_extended_routes.ts';
import { handleEasyRoutes } from './easy_routes.ts';
import { handleForensicsRoutes } from './forensics_routes.ts';
import { handleGitRoutes } from './git_routes.ts';
import { handleIntakeRoutes } from './intake_routes.ts';
import { handleJobRoutes } from './job_routes.ts';
import { handleReportRoutes } from './report_routes.ts';
import { handleScanResultRoutes } from './scan_result_routes.ts';
import { ReportService } from '../report/report_service.ts';
import { classifyRateLimitRoute, SlidingRateLimiter } from './rate_limiter.ts';
import { applySecurityHeaders, getClientIp, handleCorsPreflight, isRequestHttps, parseAllowedOrigins } from './security_headers.ts';
import { seedObservatoryDatabase } from './seed_demo.ts';
import { handleSettingsRoutes } from './settings_routes.ts';
import { handleSetupRoutes } from './setup_routes.ts';

export interface ObservatoryServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  storage?: SnapshotStorage;
  repoRoot?: string;
  viewerDir?: string;
  seedIfEmpty?: boolean;
  backupsDir?: string;
  logger?: StructuredLogger;
}

export interface ObservatoryServerInstance {
  server: Server;
  storage: SnapshotStorage;
  host: string;
  port: number;
  start: () => Promise<{ host: string; port: number; url: string }>;
  stop: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;

function makeSendJson(requestId: string) {
  return (res: ServerResponse, statusCode: number, payload: unknown, contentType = 'application/json; charset=utf-8'): void => {
    const body = JSON.stringify(payload, null, 2);
    res.writeHead(statusCode, {
      'Content-Type': contentType,
      'Content-Length': Buffer.byteLength(body, 'utf8'),
      'X-Request-Id': requestId,
      'Cache-Control': 'no-store',
    });
    res.end(body);
  };
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        rejectBody(new AuthError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 8MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolveBody({});
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return rejectBody(new AuthError(400, 'INVALID_JSON', 'JSON payload must be an object.'));
        }
        resolveBody(parsed as Record<string, unknown>);
      } catch {
        rejectBody(new AuthError(400, 'INVALID_JSON', 'Invalid JSON payload.'));
      }
    });

    req.on('error', (err) => rejectBody(err));
  });
}

function serveStaticAsset(viewerDir: string, reqPath: string, res: ServerResponse): boolean {
  const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolvedRoot = resolve(viewerDir);
  let realRoot = resolvedRoot;
  try {
    realRoot = realpathSync(resolvedRoot);
  } catch {
    return false;
  }
  const candidate = resolve(normalize(join(realRoot, relPath)));
  const rootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;

  if (candidate !== realRoot && !candidate.startsWith(rootPrefix)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ code: 'FORBIDDEN', message: 'Forbidden path.' }));
    return true;
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) return false;

  // Guard against symlink escapes out of viewer/.
  let realCandidate = candidate;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return false;
  }
  if (!realCandidate.startsWith(rootPrefix)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ code: 'FORBIDDEN', message: 'Forbidden symlink target.' }));
    return true;
  }

  const content = readFileSync(realCandidate);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[extname(realCandidate).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': content.length,
    'Cache-Control': 'no-cache',
  });
  res.end(content);
  return true;
}

function sanitizeFileMap(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const files: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') files[k] = v;
  }
  return Object.keys(files).length > 0 ? files : null;
}

function resolveRoutePermission(pathname: string): RoutePermissionGroup {
  if (pathname.startsWith('/api/backup')) return 'backup';
  if (pathname.startsWith('/api/audit')) return 'audit';
  if (pathname.startsWith('/api/auth/users')) return 'users';
  if (pathname.startsWith('/api/settings') || pathname.startsWith('/api/rules')) return 'settings';
  if (pathname.startsWith('/api/jobs')) return 'jobs';
  if (pathname.startsWith('/api/scan') || pathname.startsWith('/api/intake') || pathname.startsWith('/api/easy/scan-local') || pathname.startsWith('/api/easy/paste-check')) return 'scans';
  if (pathname.startsWith('/api/crud/projects') || pathname.startsWith('/api/easy/repos')) return 'projects';
  return 'findings';
}

export function createObservatoryServer(options: ObservatoryServerOptions = {}): ObservatoryServerInstance {
  const repoRoot = options.repoRoot ?? resolve(import.meta.dirname, '..', '..');
  const viewerDir = options.viewerDir ?? join(repoRoot, 'viewer');
  const backupsDir = options.backupsDir ?? join(repoRoot, 'backups');
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4173;
  const startedAtMs = Date.now();
  const allowedOrigins = parseAllowedOrigins();
  const logger = options.logger ?? createLogger();
  const limiter = new SlidingRateLimiter();

  const ownsStorage = !options.storage;
  const storage = options.storage ?? new SnapshotStorage(options.dbPath ?? ':memory:');
  storage.runMigrationsDir(join(repoRoot, 'migrations'));

  const shouldSeed = options.seedIfEmpty ?? process.env.CODEGRAPH_DEMO === '1';
  if (shouldSeed) seedObservatoryDatabase(storage, repoRoot);

  const auth = new AuthService(storage.db);
  const sessions = new SessionService(storage.db, auth);
  const audit = new AuditService(storage.db);
  const backup = new BackupService(storage.db, storage.dbPath, backupsDir);
  const jobs = new JobRunner(storage.db, 2);
  const workspaces = new WorkspaceManager(join(repoRoot, 'data', 'workspaces'));
  const reports = new ReportService(storage.db, join(repoRoot, 'data', 'reports'));

  const analyzer = new CodeGraphAnalyzer(storage);
  const pipeline = new MultiStageCompilerPipeline(storage);
  const crudService = new CrudEntityService(storage.db);

  const server = createServer(async (req, res) => {
    const requestId = typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
      ? req.headers['x-request-id'].trim().slice(0, 64)
      : randomUUID().slice(0, 12);
    const reqStart = Date.now();
    const sendJson = makeSendJson(requestId);
    const method = req.method ?? 'GET';
    const parsedUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const pathname = parsedUrl.pathname;
    const ip = getClientIp(req);
    let currentUserId: string | undefined;

    applySecurityHeaders(req, res, { allowedOrigins, isHttps: isRequestHttps(req) });

    res.on('finish', () => {
      if (pathname.startsWith('/api/')) {
        logger.logHttpRequest({
          requestId,
          userId: currentUserId,
          method,
          path: pathname,
          status: res.statusCode,
          latencyMs: Date.now() - reqStart,
        });
      }
    });

    try {
      if (handleCorsPreflight(req, res, allowedOrigins)) return;

      if (pathname.startsWith('/api/')) {
        const routeLimit = classifyRateLimitRoute(pathname);
        const decision = limiter.check(ip, routeLimit.routeKey, routeLimit.isAuth);
        res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
        if (!decision.allowed) {
          res.setHeader('Retry-After', String(decision.retryAfterSeconds));
          return sendJson(res, 429, {
            code: 'RATE_LIMITED',
            message: 'Too many requests. Please wait a moment and try again.',
            requestId,
          });
        }
      }

      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          status: 'ok',
          service: 'codegraph-observatory',
          version: '0.3.0',
          nodeVersion: process.version,
          uptimeSeconds: Number(((Date.now() - startedAtMs) / 1000).toFixed(2)),
        });
      }

      const session = sessions.resolveRequestSession(req);
      currentUserId = session?.user.id;

      if (await handleSetupRoutes(req, res, method, pathname, { db: storage.db, auth, sessions, audit, readJsonBody, sendJson, getIp: getClientIp, requestId })) {
        return;
      }

      if (await handleAuthRoutes(req, res, method, pathname, parsedUrl, { auth, sessions, audit, session, readJsonBody, sendJson, getIp: getClientIp, requestId })) {
        return;
      }

      if (pathname.startsWith('/api/')) {
        requirePermission(session, resolveRoutePermission(pathname));
      }

      if (await handleSettingsRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, audit, session, readJsonBody, sendJson, getIp: getClientIp, requestId })) {
        return;
      }

      if (await handleBackupRoutes(req, res, method, pathname, parsedUrl, { backup, audit, session, readJsonBody, sendJson, getIp: getClientIp, requestId })) {
        return;
      }

      if (await handleJobRoutes(req, res, method, pathname, parsedUrl, { jobs, session, sendJson, requestId })) {
        return;
      }

      if (await handleIntakeRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, jobs, workspaces, audit, session, readJsonBody, sendJson, getIp: getClientIp, requestId })) {
        return;
      }

      if (await handleScanResultRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, session, readJsonBody, sendJson, requestId })) {
        return;
      }

      if (await handleAnalysisRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, workspaces, session, readJsonBody, sendJson, requestId })) {
        return;
      }

      if (await handleGitRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, workspaces, jobs, session, readJsonBody, sendJson, requestId })) {
        return;
      }

      if (await handleBatchRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, jobs, workspaces, session, readJsonBody, sendJson, requestId })) {
        return;
      }

      if (await handleReportRoutes(req, res, method, pathname, parsedUrl, { db: storage.db, reports, session, readJsonBody, sendJson, requestId })) {
        return;
      }

      if (method === 'GET' && pathname === '/api/runs') {
        const { limit } = parsePaginationParams(parsedUrl.searchParams, 50, 200);
        const project = parsedUrl.searchParams.get('project');
        const runs = project ? storage.listRunsForProject(project).slice(0, limit) : storage.listAllRuns(limit);
        return sendJson(res, 200, { runs });
      }

      const sarifMatch = /^\/api\/runs\/([^/]+)\/sarif$/.exec(pathname);
      if (method === 'GET' && sarifMatch) {
        const runId = decodeURIComponent(sarifMatch[1]);
        const snapshot = storage.loadSnapshot(runId);
        if (!snapshot) return sendJson(res, 404, { code: 'NOT_FOUND', message: `Run '${runId}' not found.`, requestId });
        const extended = storage.loadExtendedArtifacts(runId);
        const sarif = extended.latestSarif?.sarif ?? buildSarifReport(snapshot, snapshot.violations);
        return sendJson(res, 200, sarif, 'application/sarif+json; charset=utf-8');
      }

      const runDetailMatch = /^\/api\/runs\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && runDetailMatch) {
        const runId = decodeURIComponent(runDetailMatch[1]);
        const snapshot = storage.loadSnapshot(runId);
        if (!snapshot) return sendJson(res, 404, { code: 'NOT_FOUND', message: `Run '${runId}' not found.`, requestId });
        const extended = storage.loadExtendedArtifacts(runId);
        const avgMi =
          extended.halsteadByFile.length > 0
            ? Number((extended.halsteadByFile.reduce((s, h) => s + h.maintainabilityIndex, 0) / extended.halsteadByFile.length).toFixed(2))
            : 100;
        const sarifLog = extended.latestSarif?.sarif ?? buildSarifReport(snapshot, snapshot.violations, { averageMaintainabilityIndex: avgMi });
        return sendJson(res, 200, {
          ...snapshot,
          symbols: extended.symbols,
          callReferences: extended.callReferences,
          halsteadByFile: extended.halsteadByFile,
          averageMaintainabilityIndex: avgMi,
          healthSummary: buildProjectHealthSummary(snapshot, 8),
          buildOrder: computeTopologicalBuildOrder(snapshot.modules, snapshot.edges, false),
          sarifSummary: validateSarifLog(sarifLog),
        });
      }

      if (method === 'POST' && pathname === '/api/scan/inline') {
        const body = await readJsonBody(req);
        const files = body.scanWorkspace === true ? collectWorkspaceSourceFiles(repoRoot) : sanitizeFileMap(body.files);
        if (!files) return sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'Provide a non-empty files map or scanWorkspace: true.', requestId });
        const persist = body.persist === true;
        const execution = pipeline.execute({
          projectName: typeof body.projectName === 'string' && body.projectName.trim() ? body.projectName.trim() : 'inline-sandbox',
          commitSha: typeof body.commitSha === 'string' && body.commitSha.trim() ? body.commitSha.trim() : 'INLINE',
          branchName: typeof body.branchName === 'string' && body.branchName.trim() ? body.branchName.trim() : 'sandbox',
          files,
          boundaryRules: Array.isArray(body.boundaryRules) ? (body.boundaryRules as LayerBoundaryRule[]) : undefined,
          thresholds: body.thresholds && typeof body.thresholds === 'object' ? (body.thresholds as Partial<RuleEngineThresholds>) : undefined,
          persist,
        });
        return sendJson(res, 200, {
          ...execution.snapshot,
          symbols: execution.symbols,
          callReferences: execution.callReferences,
          halsteadByFile: execution.halsteadByFile,
          averageMaintainabilityIndex: execution.averageMaintainabilityIndex,
          enhancedViolations: execution.enhancedViolations,
          buildOrder: execution.buildOrder,
          duplicates: execution.duplicates,
          sarifSummary: validateSarifLog(execution.sarif),
          sarif: execution.sarif,
          stages: execution.stages,
          healthSummary: buildProjectHealthSummary(execution.snapshot, 8),
          persisted: persist,
        });
      }

      if (method === 'POST' && pathname === '/api/impact') {
        const body = await readJsonBody(req);
        const changedFiles = Array.isArray(body.changedFiles)
          ? body.changedFiles.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];
        if (changedFiles.length === 0) return sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'changedFiles must be a non-empty array.', requestId });
        const includeTypeOnly = body.includeTypeOnly === true;
        let modules;
        let edges;
        if (typeof body.runId === 'string' && body.runId.trim()) {
          const snap = storage.loadSnapshot(body.runId.trim());
          if (!snap) return sendJson(res, 404, { code: 'NOT_FOUND', message: `Run '${body.runId}' not found.`, requestId });
          modules = snap.modules;
          edges = snap.edges;
        } else {
          const cleanFiles = sanitizeFileMap(body.files);
          if (!cleanFiles) return sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'Provide either runId or files map.', requestId });
          const transient = pipeline.execute({ projectName: 'impact-transient', commitSha: 'HEAD', branchName: 'main', files: cleanFiles, persist: false });
          modules = transient.snapshot.modules;
          edges = transient.snapshot.edges;
        }
        return sendJson(res, 200, {
          impact: computeBlastRadius({ modules, edges, changedFiles, includeTypeOnly }),
          buildOrder: computeTopologicalBuildOrder(modules, edges, includeTypeOnly),
        });
      }

      if (method === 'GET' && pathname === '/api/diff') {
        const baseRunId = parsedUrl.searchParams.get('base') ?? '';
        const headRunId = parsedUrl.searchParams.get('head') ?? '';
        if (!baseRunId || !headRunId) return sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'Query parameters base and head are required.', requestId });
        const baseSnap = storage.loadSnapshot(baseRunId);
        const headSnap = storage.loadSnapshot(headRunId);
        if (!baseSnap || !headSnap) return sendJson(res, 404, { code: 'NOT_FOUND', message: 'One or both snapshot run IDs were not found.', requestId });
        const baseModMap = new Map(baseSnap.modules.map((m) => [m.filePath, m]));
        const changedModules = headSnap.modules
          .filter((hm) => {
            const bm = baseModMap.get(hm.filePath);
            return bm && bm.contentSha256 !== hm.contentSha256;
          })
          .map((hm) => {
            const bm = baseModMap.get(hm.filePath)!;
            return { filePath: hm.filePath, locDelta: hm.logicalLoc - bm.logicalLoc, complexityDelta: hm.cyclomaticComplexity - bm.cyclomaticComplexity };
          })
          .sort((a, b) => a.filePath.localeCompare(b.filePath));
        return sendJson(res, 200, { diff: analyzer.diffSnapshots(baseRunId, headRunId), baseRun: baseSnap.run, headRun: headSnap.run, changedModules });
      }

      if (pathname === '/api/rules') {
        if (method === 'GET') {
          return sendJson(res, 200, {
            builtInRules: new RuleRegistry().listRules(),
            thresholds: pipeline.getRuleRegistry().getThresholds(),
            customRules: storage.listCustomRules(),
          });
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          if (typeof body.ruleId !== 'string' || typeof body.name !== 'string') {
            return sendJson(res, 400, { code: 'VALIDATION_ERROR', message: 'ruleId and name are required.', requestId });
          }
          const saved = storage.upsertCustomRule({
            ruleId: body.ruleId.trim(),
            name: body.name.trim(),
            category: (typeof body.category === 'string' ? body.category : 'custom') as RuleCategory,
            severity: (typeof body.severity === 'string' ? body.severity : 'WARN') as ExtendedRuleSeverity,
            enabled: body.enabled !== false,
            config: body.config && typeof body.config === 'object' && !Array.isArray(body.config) ? (body.config as Record<string, unknown>) : {},
            description: typeof body.description === 'string' ? body.description : 'Custom observatory rule',
          });
          return sendJson(res, 200, { rule: saved });
        }
      }

      if (await handleForensicsRoutes(req, res, pathname, storage)) return;
      if (await handleEasyExtendedRoutes(method, pathname, req, res, storage)) return;
      if (await handleEasyRoutes(method, pathname, req, res, storage, jobs, session?.user.id ?? null)) return;
      if (await handleCrudRoutes(method, pathname, req, res, crudService)) return;

      if (method === 'GET' && serveStaticAsset(viewerDir, pathname, res)) return;
      sendJson(res, 404, { code: 'NOT_FOUND', message: `Route not found: ${method} ${pathname}`, requestId });
    } catch (err) {
      if (err instanceof AuthError) {
        return sendJson(res, err.statusCode, { code: err.code, message: err.message, requestId });
      }
      logger.error('unhandled_request_error', {
        requestId,
        userId: currentUserId,
        method,
        path: pathname,
        meta: { error: err instanceof Error ? err.message : 'Unknown error' },
      });
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.', requestId });
    }
  });

  const stop = (): Promise<void> =>
    new Promise((resolveStop) => {
      server.close(() => {
        if (ownsStorage) storage.close();
        resolveStop();
      });
    });

  const onSignal = () => {
    logger.info('shutdown_signal_received');
    void stop().finally(() => process.exit(0));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const instance: ObservatoryServerInstance = {
    server,
    storage,
    host,
    port: requestedPort,
    start: () =>
      new Promise((resolveStart, rejectStart) => {
        server.once('error', rejectStart);
        server.listen(requestedPort, host, () => {
          server.removeListener('error', rejectStart);
          const addr = server.address() as AddressInfo | null;
          instance.port = addr ? addr.port : requestedPort;
          logger.info('server_started', { meta: { url: `http://${host}:${instance.port}` } });
          resolveStart({ host, port: instance.port, url: `http://${host}:${instance.port}` });
        });
      }),
    stop,
  };

  return instance;
}
