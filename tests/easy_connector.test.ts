import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { computeHealthReport, HealthGraderService, scoreToGrade } from '../src/query/health_grader.ts';
import { parseGitHubUrl, RepoConnectorService, validateLocalDirectory } from '../src/query/repo_connector.ts';
import { SnapshotStorage } from '../src/storage.ts';
import { createObservatoryServer } from '../src/web/viewer_server.ts';

describe('Easy Connector, Health Grader & Guided Workflow E2E', () => {
  let tempDir: string;
  let storage: SnapshotStorage;
  let baseUrl: string;
  let stopServer: () => Promise<void>;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-easy-test-'));
    const dbPath = path.join(tempDir, 'test.db');
    storage = new SnapshotStorage(dbPath);
    const server = createObservatoryServer({
      port: 0,
      host: '127.0.0.1',
      storage,
      repoRoot: process.cwd(),
      seedIfEmpty: false,
    });
    const info = await server.start();
    baseUrl = info.url;
    stopServer = server.stop;
  });

  after(async () => {
    await stopServer();
    storage.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('computes A-F health grades and plain-English action items', () => {
    assert.equal(scoreToGrade(95), 'A');
    assert.equal(scoreToGrade(85), 'B');
    assert.equal(scoreToGrade(75), 'C');
    assert.equal(scoreToGrade(65), 'D');
    assert.equal(scoreToGrade(40), 'F');

    const clean = computeHealthReport({
      totalFiles: 10,
      totalLines: 500,
      cycleCount: 0,
      unusedFiles: [],
      highRiskFiles: [],
      duplicateBlocks: [],
    });
    assert.equal(clean.grade, 'A');
    assert.equal(clean.numericScore, 100);
    assert.equal(clean.actionItems.length, 0);

    const messy = computeHealthReport({
      totalFiles: 20,
      totalLines: 2500,
      cycleCount: 3,
      unusedFiles: ['src/old.ts', 'src/unused.ts'],
      highRiskFiles: [{ path: 'src/god.ts', reason: 'High complexity (25)' }],
      duplicateBlocks: [{ fileA: 'src/a.ts', fileB: 'src/b.ts', lines: 18 }],
    });
    assert.ok(['D', 'F'].includes(messy.grade));
    assert.ok(messy.numericScore < 70);
    assert.ok(messy.actionItems.length >= 4);
    assert.equal(messy.unusedFiles.length, 2);
  });

  it('validates GitHub URLs and local directories safely', () => {
    const parsed = parseGitHubUrl('https://github.com/octocat/Hello-World.git');
    assert.equal(parsed.owner, 'octocat');
    assert.equal(parsed.repo, 'Hello-World');
    assert.equal(parsed.normalizedUrl, 'https://github.com/octocat/Hello-World');

    assert.throws(() => parseGitHubUrl('http://evil.com/foo/bar'), /valid GitHub/i);
    assert.throws(() => parseGitHubUrl('https://github.com/owner/../evil'), /valid GitHub/i);

    const validDir = validateLocalDirectory(tempDir);
    assert.equal(validDir, path.resolve(tempDir));
    assert.throws(() => validateLocalDirectory(path.join(tempDir, 'nonexistent')), /does not exist/i);
  });

  it('persists connected repos, schedules, health summaries, and action items', () => {
    const db = storage.db;
    const connector = new RepoConnectorService(db);
    const grader = new HealthGraderService(db);

    const repo = connector.registerRepo({
      name: 'demo-app',
      sourceType: 'local',
      localPath: tempDir,
    });
    assert.equal(repo.name, 'demo-app');
    assert.equal(repo.last_grade, 'N/A');

    const schedule = connector.upsertSchedule(repo.id, 'daily', true, true);
    assert.equal(schedule.frequency, 'daily');
    assert.equal(schedule.enabled, true);

    const { summary, actionItems } = grader.gradeAndPersist('run-unit-1', repo.id, {
      totalFiles: 5,
      totalLines: 200,
      cycleCount: 1,
      unusedFiles: ['orphan.ts'],
      highRiskFiles: [],
      duplicateBlocks: [],
    });
    assert.equal(summary.grade, 'B');
    assert.ok(actionItems.length >= 2);

    const toggled = grader.toggleActionItem(actionItems[0].id, true);
    assert.equal(toggled?.completed, true);

    const updatedRepo = connector.getRepoById(repo.id);
    assert.equal(updatedRepo?.last_grade, 'B');
    assert.equal(updatedRepo?.last_run_id, 'run-unit-1');

    assert.equal(connector.deleteRepo(repo.id), true);
  });

  it('supports paste-check, scan-local, health lookup, and repo CRUD over HTTP', async () => {
    const pasteRes = await fetch(`${baseUrl}/api/easy/paste-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'hello.ts',
        code: 'export function greet(name: string) { return `Hello ${name}`; }\n',
      }),
    });
    const pasteBody = await pasteRes.json();
    assert.equal(pasteRes.status, 200, JSON.stringify(pasteBody));
    const pasteData = pasteBody as { runId: string; summary: { grade: string } };
    assert.ok(pasteData.runId.startsWith('paste-'));
    assert.equal(pasteData.summary.grade, 'A');

    const sampleDir = path.join(tempDir, 'sample-proj');
    fs.mkdirSync(sampleDir, { recursive: true });
    fs.writeFileSync(path.join(sampleDir, 'index.ts'), 'export const x = 1;\n', 'utf8');

    const localRes = await fetch(`${baseUrl}/api/easy/scan-local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: sampleDir, name: 'sample-proj' }),
    });
    assert.equal(localRes.status, 200);
    const localData = (await localRes.json()) as { runId: string; repo: { id: string; name: string } };
    assert.equal(localData.repo.name, 'sample-proj');

    const healthRes = await fetch(`${baseUrl}/api/easy/health/${encodeURIComponent(localData.runId)}`);
    assert.equal(healthRes.status, 200);
    const healthData = (await healthRes.json()) as { summary: { run_id: string } };
    assert.equal(healthData.summary.run_id, localData.runId);

    const reposRes = await fetch(`${baseUrl}/api/easy/repos`);
    assert.equal(reposRes.status, 200);
    const reposData = (await reposRes.json()) as { repos: Array<{ id: string }> };
    assert.ok(reposData.repos.some((r) => r.id === localData.repo.id));

    const delRes = await fetch(`${baseUrl}/api/easy/repos/${encodeURIComponent(localData.repo.id)}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const badGhRes = await fetch(`${baseUrl}/api/easy/connect-github`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'not-a-github-url' }),
    });
    assert.equal(badGhRes.status, 400);
  });
});
