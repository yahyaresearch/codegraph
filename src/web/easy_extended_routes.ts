import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  BadgeExporterService,
  type BadgeStyle,
  type ReportExportInput,
} from '../query/badge_exporter.ts';
import {
  PortfolioManagerService,
  type GradeLetter,
  type PortfolioMemberRole,
  type WebhookProvider,
} from '../query/portfolio_manager.ts';
import { runQuickLint } from '../query/quick_linter.ts';
import type { SnapshotStorage } from '../storage.ts';

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res: ServerResponse, statusCode: number, contentType: string, body: string): void {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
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

export async function handleEasyExtendedRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  storage: SnapshotStorage,
): Promise<boolean> {
  if (!pathname.startsWith('/api/easy/')) {
    return false;
  }

  const portfolioService = new PortfolioManagerService(storage.db);
  const badgeService = new BadgeExporterService(storage.db);

  // Portfolios collection
  if (pathname === '/api/easy/portfolios') {
    if (method === 'GET') {
      const portfolios = portfolioService.listPortfolios();
      const summaries = portfolios.map((p) => portfolioService.computePortfolioHealth(p.id));
      sendJson(res, 200, { portfolios, summaries });
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const name = typeof body.name === 'string' ? body.name : '';
      if (!name.trim()) {
        sendJson(res, 400, { error: 'Portfolio name is required.' });
        return true;
      }
      const created = portfolioService.createPortfolio({
        name,
        description: typeof body.description === 'string' ? body.description : '',
        ownerTeam: typeof body.ownerTeam === 'string' ? body.ownerTeam : 'engineering',
        targetGrade: (typeof body.targetGrade === 'string' ? body.targetGrade : 'B') as GradeLetter,
      });
      sendJson(res, 201, { portfolio: created });
      return true;
    }
  }

  // Portfolio member routes: /api/easy/portfolios/:id/members/:repoId?
  const memberMatch = pathname.match(/^\/api\/easy\/portfolios\/([^/]+)\/members(?:\/([^/]+))?$/);
  if (memberMatch) {
    const portfolioId = decodeURIComponent(memberMatch[1]);
    const repoIdParam = memberMatch[2] ? decodeURIComponent(memberMatch[2]) : null;

    if (method === 'POST' && !repoIdParam) {
      const body = await readJsonBody(req);
      const repoId = typeof body.repoId === 'string' ? body.repoId : '';
      if (!repoId) {
        sendJson(res, 400, { error: 'repoId is required.' });
        return true;
      }
      const member = portfolioService.addMember({
        portfolioId,
        repoId,
        weight: typeof body.weight === 'number' ? body.weight : 1.0,
        role: (typeof body.role === 'string' ? body.role : 'service') as PortfolioMemberRole,
      });
      sendJson(res, 201, { member });
      return true;
    }

    if (method === 'DELETE' && repoIdParam) {
      const removed = portfolioService.removeMember(portfolioId, repoIdParam);
      sendJson(res, removed ? 200 : 404, { removed });
      return true;
    }
  }

  // Single portfolio routes: /api/easy/portfolios/:id
  const portfolioMatch = pathname.match(/^\/api\/easy\/portfolios\/([^/]+)$/);
  if (portfolioMatch) {
    const id = decodeURIComponent(portfolioMatch[1]);
    if (method === 'GET') {
      const health = portfolioService.computePortfolioHealth(id);
      if (!health) {
        sendJson(res, 404, { error: 'Portfolio not found.' });
        return true;
      }
      sendJson(res, 200, health);
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = portfolioService.updatePortfolio(id, {
        name: typeof body.name === 'string' ? body.name : undefined,
        description: typeof body.description === 'string' ? body.description : undefined,
        ownerTeam: typeof body.ownerTeam === 'string' ? body.ownerTeam : undefined,
        targetGrade: typeof body.targetGrade === 'string' ? (body.targetGrade as GradeLetter) : undefined,
      });
      if (!updated) {
        sendJson(res, 404, { error: 'Portfolio not found.' });
        return true;
      }
      sendJson(res, 200, { portfolio: updated });
      return true;
    }
    if (method === 'DELETE') {
      const deleted = portfolioService.deletePortfolio(id);
      sendJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  // Webhooks collection
  if (pathname === '/api/easy/webhooks') {
    if (method === 'GET') {
      sendJson(res, 200, { webhooks: portfolioService.listWebhooks() });
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const name = typeof body.name === 'string' ? body.name : '';
      const targetUrl = typeof body.targetUrl === 'string' ? body.targetUrl : '';
      if (!name.trim() || !targetUrl.trim()) {
        sendJson(res, 400, { error: 'Webhook name and targetUrl are required.' });
        return true;
      }
      const created = portfolioService.createWebhook({
        name,
        targetUrl,
        provider: (typeof body.provider === 'string' ? body.provider : 'generic') as WebhookProvider,
        portfolioId: typeof body.portfolioId === 'string' ? body.portfolioId : null,
        repoId: typeof body.repoId === 'string' ? body.repoId : null,
        minGradeThreshold: (typeof body.minGradeThreshold === 'string' ? body.minGradeThreshold : 'C') as GradeLetter,
        notifyOnCycle: typeof body.notifyOnCycle === 'boolean' ? body.notifyOnCycle : true,
        notifyOnGradeDrop: typeof body.notifyOnGradeDrop === 'boolean' ? body.notifyOnGradeDrop : true,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
        secretToken: typeof body.secretToken === 'string' ? body.secretToken : '',
      });
      sendJson(res, 201, { webhook: created });
      return true;
    }
  }

  // Webhook test: /api/easy/webhooks/:id/test
  const webhookTestMatch = pathname.match(/^\/api\/easy\/webhooks\/([^/]+)\/test$/);
  if (webhookTestMatch && method === 'POST') {
    const id = decodeURIComponent(webhookTestMatch[1]);
    const webhook = portfolioService.getWebhook(id);
    if (!webhook) {
      sendJson(res, 404, { error: 'Webhook not found.' });
      return true;
    }
    const payload = portfolioService.buildWebhookPayload(webhook.provider, {
      eventType: 'manual_test',
      repoName: 'codegraph-demo',
      grade: 'B',
      score: 86,
      cycleCount: 0,
      summary: 'Test alert triggered from CodeGraph Observatory.',
      timestamp: new Date().toISOString(),
    });
    portfolioService.recordWebhookDelivery(id, 200);
    sendJson(res, 200, { delivered: true, statusCode: 200, payload });
    return true;
  }

  // Single webhook: /api/easy/webhooks/:id
  const webhookMatch = pathname.match(/^\/api\/easy\/webhooks\/([^/]+)$/);
  if (webhookMatch) {
    const id = decodeURIComponent(webhookMatch[1]);
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const updated = portfolioService.updateWebhook(id, {
        name: typeof body.name === 'string' ? body.name : undefined,
        targetUrl: typeof body.targetUrl === 'string' ? body.targetUrl : undefined,
        provider: typeof body.provider === 'string' ? (body.provider as WebhookProvider) : undefined,
        minGradeThreshold: typeof body.minGradeThreshold === 'string'
          ? (body.minGradeThreshold as GradeLetter)
          : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      if (!updated) {
        sendJson(res, 404, { error: 'Webhook not found.' });
        return true;
      }
      sendJson(res, 200, { webhook: updated });
      return true;
    }
    if (method === 'DELETE') {
      const deleted = portfolioService.deleteWebhook(id);
      sendJson(res, deleted ? 200 : 404, { deleted });
      return true;
    }
  }

  // Badges collection
  if (pathname === '/api/easy/badges') {
    if (method === 'GET') {
      sendJson(res, 200, { badges: badgeService.listBadges() });
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const badge = badgeService.generateAndSaveBadge({
        repoId: typeof body.repoId === 'string' ? body.repoId : null,
        portfolioId: typeof body.portfolioId === 'string' ? body.portfolioId : null,
        label: typeof body.label === 'string' ? body.label : 'codegraph',
        style: (typeof body.style === 'string' ? body.style : 'flat') as BadgeStyle,
        grade: (typeof body.grade === 'string' ? body.grade : 'B') as GradeLetter | 'N/A',
        score: typeof body.score === 'number' ? body.score : 85,
        baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      });
      sendJson(res, 201, { badge });
      return true;
    }
  }

  // Badge SVG endpoint: /api/easy/badges/:id.svg
  const badgeSvgMatch = pathname.match(/^\/api\/easy\/badges\/([^/]+)\.svg$/);
  if (badgeSvgMatch && method === 'GET') {
    const id = decodeURIComponent(badgeSvgMatch[1]);
    const badge = badgeService.getBadge(id);
    if (!badge) {
      sendJson(res, 404, { error: 'Badge not found.' });
      return true;
    }
    sendText(res, 200, 'image/svg+xml; charset=utf-8', badge.svgMarkup);
    return true;
  }

  // Export Markdown / HTML reports
  if (pathname === '/api/easy/export/markdown' && method === 'POST') {
    const body = await readJsonBody(req);
    const report = body as unknown as ReportExportInput;
    const markdown = badgeService.exportMarkdownReport({
      title: typeof report.title === 'string' ? report.title : 'Repository',
      grade: (typeof report.grade === 'string' ? report.grade : 'B') as GradeLetter | 'N/A',
      score: typeof report.score === 'number' ? report.score : 0,
      headline: typeof report.headline === 'string' ? report.headline : 'Health Report',
      summaryText: typeof report.summaryText === 'string' ? report.summaryText : '',
      totalFiles: Number(report.totalFiles ?? 0),
      totalLines: Number(report.totalLines ?? 0),
      cycleCount: Number(report.cycleCount ?? 0),
      unusedFileCount: Number(report.unusedFileCount ?? 0),
      highRiskCount: Number(report.highRiskCount ?? 0),
      duplicateCount: Number(report.duplicateCount ?? 0),
      actionItems: Array.isArray(report.actionItems) ? report.actionItems : [],
    });
    sendJson(res, 200, { markdown });
    return true;
  }

  if (pathname === '/api/easy/export/html' && method === 'POST') {
    const body = await readJsonBody(req);
    const report = body as unknown as ReportExportInput;
    const html = badgeService.exportHtmlReport({
      title: typeof report.title === 'string' ? report.title : 'Repository',
      grade: (typeof report.grade === 'string' ? report.grade : 'B') as GradeLetter | 'N/A',
      score: typeof report.score === 'number' ? report.score : 0,
      headline: typeof report.headline === 'string' ? report.headline : 'Health Report',
      summaryText: typeof report.summaryText === 'string' ? report.summaryText : '',
      totalFiles: Number(report.totalFiles ?? 0),
      totalLines: Number(report.totalLines ?? 0),
      cycleCount: Number(report.cycleCount ?? 0),
      unusedFileCount: Number(report.unusedFileCount ?? 0),
      highRiskCount: Number(report.highRiskCount ?? 0),
      duplicateCount: Number(report.duplicateCount ?? 0),
      actionItems: Array.isArray(report.actionItems) ? report.actionItems : [],
    });
    sendJson(res, 200, { html });
    return true;
  }

  // Quick Linter
  if (pathname === '/api/easy/quick-lint' && method === 'POST') {
    const body = await readJsonBody(req);
    const filename = typeof body.filename === 'string' ? body.filename : 'snippet.ts';
    const code = typeof body.code === 'string' ? body.code : '';
    const result = runQuickLint(filename, code);
    sendJson(res, 200, { result });
    return true;
  }

  return false;
}
