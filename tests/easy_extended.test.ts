import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { BadgeExporterService, renderBadgeSvg } from '../src/query/badge_exporter.ts';
import { PortfolioManagerService } from '../src/query/portfolio_manager.ts';
import { runQuickLint } from '../src/query/quick_linter.ts';
import { RepoConnectorService } from '../src/query/repo_connector.ts';
import { SnapshotStorage } from '../src/storage.ts';
import { createObservatoryServer, type ObservatoryServerInstance } from '../src/web/viewer_server.ts';

describe('Multi-Repo Portfolio, Alert Webhooks, Badge Exporter & Quick Linter E2E', () => {
  let tempDir: string;
  let storage: SnapshotStorage;
  let server: ObservatoryServerInstance;
  let baseUrl: string;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codegraph-easy-ext-'));
    const dbPath = path.join(tempDir, 'test.db');
    storage = new SnapshotStorage(dbPath);
    server = createObservatoryServer({
      port: 0,
      host: '127.0.0.1',
      storage,
      repoRoot: process.cwd(),
      seedDemo: false,
    });
    const addr = await server.start();
    baseUrl = addr.url;
  });

  after(async () => {
    await server.stop();
    storage.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('manages portfolios, weighted member health, and alert webhooks', () => {
    const connector = new RepoConnectorService(storage.db);
    const repoA = connector.registerRepo({ name: 'core-api', sourceType: 'local', localPath: tempDir });
    const repoB = connector.registerRepo({ name: 'web-ui', sourceType: 'local', localPath: tempDir });
    storage.db
      .prepare('UPDATE connected_repos SET last_run_id = ?, last_grade = ?, last_score = ?, status = ? WHERE id = ?')
      .run('run-a', 'A', 94, 'ready', repoA.id);
    storage.db
      .prepare('UPDATE connected_repos SET last_run_id = ?, last_grade = ?, last_score = ?, status = ? WHERE id = ?')
      .run('run-b', 'C', 74, 'ready', repoB.id);

    const pm = new PortfolioManagerService(storage.db);
    const portfolio = pm.createPortfolio({
      name: 'Platform Suite',
      description: 'Core backend and frontend',
      ownerTeam: 'platform',
      targetGrade: 'B',
    });

    pm.addMember({ portfolioId: portfolio.id, repoId: repoA.id, weight: 2.0, role: 'core' });
    pm.addMember({ portfolioId: portfolio.id, repoId: repoB.id, weight: 1.0, role: 'frontend' });

    const health = pm.computePortfolioHealth(portfolio.id);
    assert.ok(health);
    assert.equal(health.memberCount, 2);
    assert.equal(health.gradedMemberCount, 2);
    assert.equal(health.weightedScore, 87);
    assert.equal(health.grade, 'B');
    assert.equal(health.meetsTarget, true);
    assert.equal(health.atRiskCount, 1);

    const webhook = pm.createWebhook({
      name: 'Platform Slack',
      targetUrl: 'https://hooks.slack.com/services/T000/B000/XXXX',
      provider: 'slack',
      portfolioId: portfolio.id,
      minGradeThreshold: 'B',
    });

    const triggered = pm.evaluateWebhookTriggers({
      eventType: 'cycle_detected',
      repoName: 'web-ui',
      grade: 'C',
      score: 74,
      cycleCount: 2,
      summary: '2 circular dependencies detected',
      timestamp: new Date().toISOString(),
    });
    assert.equal(triggered.length, 1);
    assert.equal(triggered[0].id, webhook.id);

    const slackPayload = pm.buildWebhookPayload('slack', {
      eventType: 'cycle_detected',
      repoName: 'web-ui',
      grade: 'C',
      score: 74,
      cycleCount: 2,
      summary: '2 circular dependencies detected',
      timestamp: new Date().toISOString(),
    });
    assert.ok(typeof slackPayload.text === 'string');
    assert.ok(Array.isArray(slackPayload.blocks));

    assert.equal(pm.removeMember(portfolio.id, repoB.id), true);
    assert.equal(pm.deleteWebhook(webhook.id), true);
    assert.equal(pm.deletePortfolio(portfolio.id), true);
  });

  it('generates SVG quality badges and exports Markdown/HTML reports', () => {
    const svg = renderBadgeSvg('codegraph', 'A', 96, 'flat');
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('A (96/100)'));

    const exporter = new BadgeExporterService(storage.db);
    const badge = exporter.generateAndSaveBadge({
      label: 'health',
      style: 'flat-square',
      grade: 'B',
      score: 85,
      baseUrl,
    });
    assert.ok(badge.markdownSnippet.includes(`/api/easy/badges/${badge.id}.svg`));
    assert.ok(badge.htmlSnippet.includes('<img src='));

    const md = exporter.exportMarkdownReport({
      title: 'Demo Repo',
      grade: 'B',
      score: 85,
      headline: 'Solid structure',
      summaryText: 'No cycles found.',
      totalFiles: 12,
      totalLines: 900,
      cycleCount: 0,
      unusedFileCount: 1,
      highRiskCount: 0,
      duplicateCount: 0,
    });
    assert.ok(md.includes('# Demo Repo — CodeGraph Health Report'));
    assert.ok(md.includes('| Total Files | 12 |'));

    const html = exporter.exportHtmlReport({
      title: 'Demo Repo',
      grade: 'B',
      score: 85,
      headline: 'Solid structure',
      summaryText: 'No cycles found.',
      totalFiles: 12,
      totalLines: 900,
      cycleCount: 0,
      unusedFileCount: 1,
      highRiskCount: 0,
      duplicateCount: 0,
    });
    assert.ok(html.includes('<!doctype html>'));
    assert.ok(html.includes('Grade B (85/100)'));
  });

  it('runs quick-lint on pasted code snippets', () => {
    const code = [
      'const x: any = 1;',
      'console.log(x);',
      '// TODO: clean up',
      'eval("1+1");',
    ].join('\n');
    const result = runQuickLint('sample.ts', code);
    assert.equal(result.errorCount, 1);
    assert.equal(result.warningCount, 1);
    assert.equal(result.infoCount, 2);
    assert.ok(result.score < 100);
  });

  it('serves portfolio, webhook, badge, export, quick-lint, and viewer JS routes over HTTP', async () => {
    const createPortfolioRes = await fetch(`${baseUrl}/api/easy/portfolios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'HTTP Portfolio', ownerTeam: 'core', targetGrade: 'B' }),
    });
    assert.equal(createPortfolioRes.status, 201);
    const { portfolio } = (await createPortfolioRes.json()) as { portfolio: { id: string } };

    const listRes = await fetch(`${baseUrl}/api/easy/portfolios`);
    assert.equal(listRes.status, 200);

    const badgeRes = await fetch(`${baseUrl}/api/easy/badges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'ci', style: 'flat', grade: 'A', score: 98, baseUrl }),
    });
    assert.equal(badgeRes.status, 201);
    const { badge } = (await badgeRes.json()) as { badge: { id: string } };

    const svgRes = await fetch(`${baseUrl}/api/easy/badges/${badge.id}.svg`);
    assert.equal(svgRes.status, 200);
    assert.ok((svgRes.headers.get('content-type') ?? '').includes('image/svg+xml'));

    const lintRes = await fetch(`${baseUrl}/api/easy/quick-lint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'test.ts', code: 'const a: any = 1;' }),
    });
    assert.equal(lintRes.status, 200);
    const lintData = (await lintRes.json()) as { result: { warningCount: number } };
    assert.equal(lintData.result.warningCount, 1);

    const pvJsRes = await fetch(`${baseUrl}/portfolio_views.js`);
    assert.equal(pvJsRes.status, 200);
    const beJsRes = await fetch(`${baseUrl}/badge_export.js`);
    assert.equal(beJsRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/easy/portfolios/${portfolio.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  });
});
