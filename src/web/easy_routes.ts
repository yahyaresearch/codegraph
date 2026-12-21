import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { CodeGraphAnalyzer } from '../graph.ts';
import type { JobRunner } from '../jobs/job_runner.ts';
import { buildProjectHealthSummary } from '../metrics.ts';
import { HealthGraderService, type HealthGradeInput } from '../query/health_grader.ts';
import {
  cloneGitHubRepoToTemp,
  parseGitHubUrl,
  RepoConnectorService,
  validateLocalDirectory,
} from '../query/repo_connector.ts';
import { collectWorkspaceSourceFiles, type ScanProgressInfo } from '../scanner.ts';
import type { SnapshotStorage } from '../storage.ts';

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function loadIgnoredDirsFromSettings(storage: SnapshotStorage): Set<string> | undefined {
  try {
    const rows = storage.db
      .prepare('SELECT pattern FROM ignore_rules WHERE enabled = 1 AND category = ?')
      .all('directory') as Array<{ pattern?: string }>;
    const set = new Set<string>();
    for (const r of rows) {
      if (r.pattern) set.add(r.pattern.trim());
    }
    return set.size > 0 ? set : undefined;
  } catch {
    return undefined;
  }
}

function analyzeDirectoryToHealthInput(
  targetDir: string,
  storage: SnapshotStorage,
  runId: string,
  options?: {
    projectName?: string;
    onProgress?: (info: ScanProgressInfo) => void;
    shouldCancel?: () => boolean;
    onStage?: (stage: string, message: string) => void;
  },
): HealthGradeInput {
  const analyzer = new CodeGraphAnalyzer(storage);
  const ignoredDirs = loadIgnoredDirsFromSettings(storage);
  const files = collectWorkspaceSourceFiles(targetDir, {
    ignoredDirs,
    onProgress: options?.onProgress,
    shouldCancel: options?.shouldCancel,
  });

  if (options?.shouldCancel?.()) {
    throw new Error('Scan cancelled by user.');
  }
  options?.onStage?.('analyzing', `Analyzing dependencies across ${Object.keys(files).length} files...`);

  const analysis = analyzer.analyzeAndSave({
    projectName: options?.projectName ?? 'easy-scan',
    commitSha: runId,
    branchName: 'main',
    files,
  });
  const summary = buildProjectHealthSummary(analysis);

  const totalLines = Object.values(files).reduce((acc, content) => {
    return acc + content.split(/\r?\n/).length;
  }, 0);

  const hotspots = Array.isArray((summary as { hotspots?: unknown[] }).hotspots)
    ? (summary as { hotspots: Array<{ path: string; riskScore: number; cyclomaticComplexity: number; fanIn: number; fanOut: number }> }).hotspots
    : [];

  const highRiskFiles = hotspots
    .filter((h) => h.riskScore >= 15 || h.cyclomaticComplexity >= 12)
    .slice(0, 6)
    .map((h) => ({
      path: h.path,
      reason: `High complexity (${h.cyclomaticComplexity}) and ${h.fanIn + h.fanOut} connections`,
      score: h.riskScore,
    }));

  return {
    totalFiles: Object.keys(files).length,
    totalLines,
    cycleCount: analysis.cycles.length,
    unusedFiles: summary.orphanModules ?? [],
    highRiskFiles,
    duplicateBlocks: [],
    ruleViolations: (analysis.violations ?? []).map((v) => ({
      ruleName: v.ruleName ?? 'Architecture rule',
      message: v.message,
      filePath: v.from,
      severity: v.severity,
    })),
  };
}

export async function handleEasyRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  storage: SnapshotStorage,
  jobRunner?: JobRunner,
  actorUserId?: string | null,
): Promise<boolean> {
  if (!pathname.startsWith('/api/easy/')) {
    return false;
  }

  const db = storage.db;
  const connector = new RepoConnectorService(db);
  const grader = new HealthGraderService(db);

  try {
    if (method === 'GET' && pathname === '/api/easy/repos') {
      const repos = connector.listRepos();
      sendJson(res, 200, { repos });
      return true;
    }

    if (method === 'DELETE' && pathname.startsWith('/api/easy/repos/')) {
      const id = decodeURIComponent(pathname.slice('/api/easy/repos/'.length));
      const deleted = connector.deleteRepo(id);
      if (!deleted) {
        sendJson(res, 404, { error: 'Connected repository not found.' });
        return true;
      }
      sendJson(res, 200, { deleted: true, id });
      return true;
    }

    if (method === 'GET' && pathname.startsWith('/api/easy/health/')) {
      const runId = decodeURIComponent(pathname.slice('/api/easy/health/'.length));
      const result = grader.getHealthByRunId(runId);
      if (!result.summary) {
        sendJson(res, 404, { error: 'Health report not found for this scan.' });
        return true;
      }
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'PATCH' && pathname.startsWith('/api/easy/action-items/')) {
      const itemId = decodeURIComponent(pathname.slice('/api/easy/action-items/'.length));
      const body = await readJsonBody(req);
      const completed = Boolean(body.completed);
      const updated = grader.toggleActionItem(itemId, completed);
      if (!updated) {
        sendJson(res, 404, { error: 'Action item not found.' });
        return true;
      }
      sendJson(res, 200, { item: updated });
      return true;
    }

    if (method === 'POST' && pathname === '/api/easy/connect-github') {
      const body = await readJsonBody(req);
      const rawUrl = typeof body.url === 'string' ? body.url : '';
      const branch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main';
      const parsed = parseGitHubUrl(rawUrl);

      const repo = connector.registerRepo({
        name: `${parsed.owner}/${parsed.repo}`,
        sourceType: 'github',
        sourceUrl: parsed.normalizedUrl,
        branch,
      });

      connector.updateRepoStatus(repo.id, 'scanning');
      let cleanup: (() => void) | null = null;
      try {
        const cloned = await cloneGitHubRepoToTemp(parsed.cloneUrl, branch);
        cleanup = cloned.cleanup;
        const runId = `gh-${randomUUID().slice(0, 8)}`;
        const healthInput = analyzeDirectoryToHealthInput(cloned.tempDir, storage, runId);
        const graded = grader.gradeAndPersist(runId, repo.id, healthInput);
        const updatedRepo = connector.getRepoById(repo.id);
        sendJson(res, 200, {
          repo: updatedRepo,
          runId,
          summary: graded.summary,
          actionItems: graded.actionItems,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        connector.updateRepoStatus(repo.id, 'error', msg);
        sendJson(res, 400, { error: msg, repo: connector.getRepoById(repo.id) });
      } finally {
        if (cleanup) cleanup();
      }
      return true;
    }

    if (method === 'POST' && pathname === '/api/easy/scan-local-job') {
      if (!jobRunner) {
        sendJson(res, 503, { code: 'JOBS_UNAVAILABLE', message: 'Background job runner is not available.' });
        return true;
      }
      const body = await readJsonBody(req);
      const rawPath = typeof body.path === 'string' ? body.path : '';
      const resolvedDir = validateLocalDirectory(rawPath);
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : path.basename(resolvedDir);

      const job = jobRunner.enqueue({
        kind: 'scan-local',
        title: `Scan ${name}`,
        createdBy: actorUserId ?? null,
        meta: { name, path: resolvedDir },
        handler: async (ctx) => {
          const repo = connector.registerRepo({
            name,
            sourceType: 'local',
            localPath: resolvedDir,
          });
          connector.updateRepoStatus(repo.id, 'scanning');
          const runId = `local-${randomUUID().slice(0, 8)}`;
          try {
            const healthInput = analyzeDirectoryToHealthInput(resolvedDir, storage, runId, {
              projectName: name,
              shouldCancel: () => ctx.isCancelled(),
              onStage: (stage, message) => ctx.updateProgress({ stage, message }),
              onProgress: (info) => {
                ctx.updateProgress({
                  stage: info.stage,
                  itemsDone: info.itemsDone,
                  itemsTotal: info.itemsTotal,
                  message: info.stage === 'discovering'
                    ? `Found ${info.itemsDone} source files...`
                    : `Read ${info.itemsDone} of ${info.itemsTotal}: ${info.currentPath}`,
                });
              },
            });
            ctx.updateProgress({ stage: 'grading', message: 'Computing health score and action items...' });
            const graded = grader.gradeAndPersist(runId, repo.id, healthInput);
            return {
              repoId: repo.id,
              runId,
              grade: graded.summary.grade,
              score: graded.summary.score,
              totalFiles: healthInput.totalFiles,
              totalLines: healthInput.totalLines,
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            connector.updateRepoStatus(repo.id, 'error', msg);
            throw err;
          }
        },
      });
      sendJson(res, 202, { job });
      return true;
    }

    if (method === 'POST' && pathname === '/api/easy/scan-local') {
      const body = await readJsonBody(req);
      const rawPath = typeof body.path === 'string' ? body.path : '';
      const resolvedDir = validateLocalDirectory(rawPath);
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : path.basename(resolvedDir);

      const repo = connector.registerRepo({
        name,
        sourceType: 'local',
        localPath: resolvedDir,
      });

      connector.updateRepoStatus(repo.id, 'scanning');
      try {
        const runId = `local-${randomUUID().slice(0, 8)}`;
        const healthInput = analyzeDirectoryToHealthInput(resolvedDir, storage, runId);
        const graded = grader.gradeAndPersist(runId, repo.id, healthInput);
        const updatedRepo = connector.getRepoById(repo.id);
        sendJson(res, 200, {
          repo: updatedRepo,
          runId,
          summary: graded.summary,
          actionItems: graded.actionItems,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        connector.updateRepoStatus(repo.id, 'error', msg);
        sendJson(res, 400, { error: msg, repo: connector.getRepoById(repo.id) });
      }
      return true;
    }

    if (method === 'POST' && pathname === '/api/easy/paste-check') {
      const body = await readJsonBody(req);
      const code = typeof body.code === 'string' ? body.code : '';
      if (!code.trim()) {
        sendJson(res, 400, { error: 'Please paste some code to check.' });
        return true;
      }
      const rawFilename = typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'snippet.ts';
      const safeFilename = path.basename(rawFilename).replace(/[^A-Za-z0-9_.-]/g, '_') || 'snippet.ts';

      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-paste-'));
      try {
        fs.writeFileSync(path.join(tempDir, safeFilename), code, 'utf8');
        const runId = `paste-${randomUUID().slice(0, 8)}`;
        const healthInput = analyzeDirectoryToHealthInput(tempDir, storage, runId);
        const graded = grader.gradeAndPersist(runId, null, healthInput);
        sendJson(res, 200, {
          runId,
          summary: graded.summary,
          actionItems: graded.actionItems,
        });
      } finally {
        try {
          fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
          // Ignore temp cleanup errors
        }
      }
      return true;
    }

    sendJson(res, 404, { error: `Unknown easy API endpoint: ${method} ${pathname}` });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sendJson(res, 400, { error: msg });
    return true;
  }
}
