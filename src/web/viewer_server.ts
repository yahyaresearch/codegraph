import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve } from 'node:path';
import { CodeGraphAnalyzer } from '../graph.ts';
import { buildProjectHealthSummary } from '../metrics.ts';
import { MultiStageCompilerPipeline } from '../pipeline/compiler_pipeline.ts';
import { computeBlastRadius, computeTopologicalBuildOrder } from '../query/impact_analyzer.ts';
import { CrudEntityService } from '../query/crud_entities.ts';
import { RuleRegistry } from '../rules/rule_registry.ts';
import { buildSarifReport, validateSarifLog } from '../rules/sarif_exporter.ts';
import { collectWorkspaceSourceFiles } from '../scanner.ts';
import { SnapshotStorage } from '../storage.ts';
import type { ExtendedRuleSeverity, LayerBoundaryRule, RuleCategory, RuleEngineThresholds } from '../types.ts';
import { handleCrudRoutes } from './crud_routes.ts';
import { handleEasyRoutes } from './easy_routes.ts';
import { seedObservatoryDatabase } from './seed_demo.ts';

export interface ObservatoryServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  storage?: SnapshotStorage;
  repoRoot?: string;
  viewerDir?: string;
  seedIfEmpty?: boolean;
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
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown, contentType = 'application/json; charset=utf-8'): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        rejectBody(new Error('Request body exceeds 2MB limit'));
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
          return rejectBody(new Error('JSON payload must be an object'));
        }
        resolveBody(parsed as Record<string, unknown>);
      } catch {
        rejectBody(new Error('Invalid JSON payload'));
      }
    });

    req.on('error', (err) => rejectBody(err));
  });
}

function serveStaticAsset(viewerDir: string, reqPath: string, res: ServerResponse): boolean {
  const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolvedRoot = resolve(viewerDir);
  const candidate = resolve(normalize(join(resolvedRoot, relPath)));

  if (!candidate.startsWith(resolvedRoot)) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return true;
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) return false;

  const content = readFileSync(candidate);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[extname(candidate).toLowerCase()] ?? 'application/octet-stream',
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

/**
 * Creates and wires the CodeGraph Observatory HTTP server (`node:http`) with REST API
 * endpoints and static asset hosting from `viewer/`.
 */
export function createObservatoryServer(options: ObservatoryServerOptions = {}): ObservatoryServerInstance {
  const repoRoot = options.repoRoot ?? resolve(import.meta.dirname, '..', '..');
  const viewerDir = options.viewerDir ?? join(repoRoot, 'viewer');
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4173;
  const startedAtMs = Date.now();

  const ownsStorage = !options.storage;
  const storage = options.storage ?? new SnapshotStorage(options.dbPath ?? ':memory:');
  storage.runMigrationsDir(join(repoRoot, 'migrations'));
  if (options.seedIfEmpty ?? true) seedObservatoryDatabase(storage, repoRoot);

  const analyzer = new CodeGraphAnalyzer(storage);
  const pipeline = new MultiStageCompilerPipeline(storage);
  const crudService = new CrudEntityService(storage.db);

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET';
      const parsedUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const pathname = parsedUrl.pathname;

      if (method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          status: 'ok',
          service: 'codegraph-observatory',
          version: '0.2.0',
          nodeVersion: process.version,
          runCount: storage.listAllRuns(1000).length,
          uptimeSeconds: Number(((Date.now() - startedAtMs) / 1000).toFixed(2)),
        });
      }

      if (method === 'GET' && pathname === '/api/runs') {
        const project = parsedUrl.searchParams.get('project');
        const runs = project ? storage.listRunsForProject(project) : storage.listAllRuns(100);
        return sendJson(res, 200, { runs });
      }

      const sarifMatch = /^\/api\/runs\/([^/]+)\/sarif$/.exec(pathname);
      if (method === 'GET' && sarifMatch) {
        const runId = decodeURIComponent(sarifMatch[1]);
        const snapshot = storage.loadSnapshot(runId);
        if (!snapshot) return sendJson(res, 404, { error: `Run '${runId}' not found` });
        const extended = storage.loadExtendedArtifacts(runId);
        const sarif = extended.latestSarif?.sarif ?? buildSarifReport(snapshot, snapshot.violations);
        return sendJson(res, 200, sarif, 'application/sarif+json; charset=utf-8');
      }

      const runDetailMatch = /^\/api\/runs\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && runDetailMatch) {
        const runId = decodeURIComponent(runDetailMatch[1]);
        const snapshot = storage.loadSnapshot(runId);
        if (!snapshot) return sendJson(res, 404, { error: `Run '${runId}' not found` });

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
        if (!files) return sendJson(res, 400, { error: 'Provide a non-empty `files` map or `scanWorkspace: true`' });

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
        if (changedFiles.length === 0) return sendJson(res, 400, { error: '`changedFiles` must be a non-empty array' });

        const includeTypeOnly = body.includeTypeOnly === true;
        let modules;
        let edges;

        if (typeof body.runId === 'string' && body.runId.trim()) {
          const snap = storage.loadSnapshot(body.runId.trim());
          if (!snap) return sendJson(res, 404, { error: `Run '${body.runId}' not found` });
          modules = snap.modules;
          edges = snap.edges;
        } else {
          const cleanFiles = sanitizeFileMap(body.files);
          if (!cleanFiles) return sendJson(res, 400, { error: 'Provide either `runId` or `files` map' });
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
        if (!baseRunId || !headRunId) return sendJson(res, 400, { error: 'Query parameters `base` and `head` are required' });

        const baseSnap = storage.loadSnapshot(baseRunId);
        const headSnap = storage.loadSnapshot(headRunId);
        if (!baseSnap || !headSnap) return sendJson(res, 404, { error: 'One or both snapshot run IDs were not found' });

        const baseModMap = new Map(baseSnap.modules.map((m) => [m.filePath, m]));
        const changedModules = headSnap.modules
          .filter((hm) => {
            const bm = baseModMap.get(hm.filePath);
            return bm && bm.contentSha256 !== hm.contentSha256;
          })
          .map((hm) => {
            const bm = baseModMap.get(hm.filePath)!;
            return {
              filePath: hm.filePath,
              locDelta: hm.logicalLoc - bm.logicalLoc,
              complexityDelta: hm.cyclomaticComplexity - bm.cyclomaticComplexity,
            };
          })
          .sort((a, b) => a.filePath.localeCompare(b.filePath));

        return sendJson(res, 200, {
          diff: analyzer.diffSnapshots(baseRunId, headRunId),
          baseRun: baseSnap.run,
          headRun: headSnap.run,
          changedModules,
        });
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
            return sendJson(res, 400, { error: '`ruleId` and `name` are required' });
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

      if (await handleEasyRoutes(method, pathname, req, res, storage)) return;
      if (await handleCrudRoutes(method, pathname, req, res, crudService)) return;

      if (method === 'GET' && serveStaticAsset(viewerDir, pathname, res)) return;
      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, message.includes('JSON') || message.includes('limit') ? 400 : 500, { error: message });
    }
  });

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
          resolveStart({ host, port: instance.port, url: `http://${host}:${instance.port}` });
        });
      }),
    stop: () =>
      new Promise((resolveStop) => {
        server.close(() => {
          if (ownsStorage) storage.close();
          resolveStop();
        });
      }),
  };

  return instance;
}
