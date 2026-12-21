import { existsSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import {
  inspectGitRepository,
  searchCommentsAcrossFiles,
  summarizePastedCode,
} from '../query/git_forensics.ts';
import {
  generateCiWorkflowYaml,
  generateReadmeMarkdown,
  runSecurityAndHygieneScan,
} from '../query/security_scanner.ts';
import { collectWorkspaceSourceFiles } from '../scanner.ts';

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Handles Git commit/committer forensics, comment search, pasted-code breakdown,
 * security/TODO/AI-slop scanning, file tree reading, and README/CI generators.
 */
export async function handleForensicsRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  storage?: { clearAll?: () => void; getDatabase?: () => { exec: (sql: string) => void } },
): Promise<boolean> {
  if (req.method === 'POST' && pathname === '/api/workspace/clear') {
    try {
      const db = storage?.getDatabase?.();
      if (db) {
        db.exec(`
          DELETE FROM rule_violations;
          DELETE FROM detected_cycles;
          DELETE FROM dependency_edges;
          DELETE FROM module_nodes;
          DELETE FROM analysis_runs;
        `);
      }
      sendJson(res, 200, { cleared: true });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Clear failed' });
    }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/forensics/git') {
    try {
      const body = await readJsonBody(req);
      const repoPath = typeof body.repoPath === 'string' && body.repoPath.trim() ? body.repoPath.trim() : process.cwd();
      const maxCommits = typeof body.maxCommits === 'number' ? body.maxCommits : 100;
      sendJson(res, 200, inspectGitRepository(repoPath, maxCommits));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Git inspection failed' });
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/forensics/comments') {
    try {
      const body = await readJsonBody(req);
      const query = typeof body.query === 'string' ? body.query : '';
      const files =
        body.files && typeof body.files === 'object'
          ? (body.files as Record<string, string>)
          : collectWorkspaceSourceFiles(
              typeof body.repoPath === 'string' && body.repoPath.trim() ? body.repoPath.trim() : process.cwd(),
            );
      const matches = searchCommentsAcrossFiles(files, query);
      sendJson(res, 200, { totalMatches: matches.length, matches: matches.slice(0, 250) });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Comment search failed' });
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/forensics/explain-lines') {
    try {
      const body = await readJsonBody(req);
      const filePath = typeof body.filePath === 'string' && body.filePath.trim() ? body.filePath.trim() : 'snippet.ts';
      const content = typeof body.content === 'string' ? body.content : '';
      sendJson(res, 200, summarizePastedCode(filePath, content));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Line summary failed' });
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/forensics/security') {
    try {
      const body = await readJsonBody(req);
      const files =
        body.files && typeof body.files === 'object'
          ? (body.files as Record<string, string>)
          : collectWorkspaceSourceFiles(
              typeof body.repoPath === 'string' && body.repoPath.trim() ? body.repoPath.trim() : process.cwd(),
            );
      sendJson(res, 200, runSecurityAndHygieneScan(files));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Security scan failed' });
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/forensics/files') {
    try {
      const body = await readJsonBody(req);
      const repoPath = typeof body.repoPath === 'string' && body.repoPath.trim() ? body.repoPath.trim() : process.cwd();
      const targetFile = typeof body.filePath === 'string' ? body.filePath.trim() : '';
      if (targetFile) {
        const full = resolve(join(repoPath, targetFile));
        if (!full.startsWith(resolve(repoPath)) || !existsSync(full)) {
          sendJson(res, 404, { error: 'File not found' });
          return true;
        }
        sendJson(res, 200, { filePath: targetFile, content: readFileSync(full, 'utf8') });
        return true;
      }
      const files = collectWorkspaceSourceFiles(repoPath);
      sendJson(res, 200, { files: Object.keys(files).sort() });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'File listing failed' });
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/forensics/generate-readme') {
    try {
      const body = await readJsonBody(req);
      const repoPath = typeof body.repoPath === 'string' && body.repoPath.trim() ? body.repoPath.trim() : process.cwd();
      const files = collectWorkspaceSourceFiles(repoPath);
      const totalLoc = Object.values(files).reduce((s, c) => s + c.split(/\r?\n/).length, 0);
      const markdown = generateReadmeMarkdown({
        projectName: typeof body.projectName === 'string' ? body.projectName : 'repository',
        filePaths: Object.keys(files),
        totalLoc,
        grade: typeof body.grade === 'string' ? body.grade : 'A',
      });
      sendJson(res, 200, { markdown });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'README generation failed' });
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/forensics/generate-ci') {
    const body = await readJsonBody(req).catch(() => ({}));
    const branch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main';
    sendJson(res, 200, { yaml: generateCiWorkflowYaml(branch) });
    return true;
  }

  return false;
}
