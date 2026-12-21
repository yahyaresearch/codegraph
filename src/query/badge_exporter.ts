import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { GradeLetter } from './portfolio_manager.ts';

export type BadgeStyle = 'flat' | 'flat-square' | 'plastic' | 'for-the-badge';

export interface QualityBadgeRecord {
  id: string;
  repoId: string | null;
  portfolioId: string | null;
  label: string;
  style: BadgeStyle;
  grade: GradeLetter | 'N/A';
  score: number;
  svgMarkup: string;
  markdownSnippet: string;
  htmlSnippet: string;
  createdAt: string;
  updatedAt: string;
}

export interface GenerateBadgeInput {
  repoId?: string | null;
  portfolioId?: string | null;
  label?: string;
  style?: BadgeStyle;
  grade: GradeLetter | 'N/A';
  score: number;
  baseUrl?: string;
}

export interface ReportExportInput {
  title: string;
  grade: GradeLetter | 'N/A';
  score: number;
  headline: string;
  summaryText: string;
  totalFiles: number;
  totalLines: number;
  cycleCount: number;
  unusedFileCount: number;
  highRiskCount: number;
  duplicateCount: number;
  actionItems?: Array<{
    priority: string;
    title: string;
    plainEnglish: string;
    filePath: string;
    effortLabel: string;
  }>;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(value: string): string {
  return escapeXml(value);
}

export function gradeColorHex(grade: GradeLetter | 'N/A'): string {
  switch (grade) {
    case 'A':
      return '#2ea44f';
    case 'B':
      return '#3fb950';
    case 'C':
      return '#d29922';
    case 'D':
      return '#db6d28';
    case 'F':
      return '#f85149';
    default:
      return '#6e7681';
  }
}

export function renderBadgeSvg(
  label: string,
  grade: GradeLetter | 'N/A',
  score: number,
  style: BadgeStyle = 'flat',
): string {
  const safeLabel = escapeXml(label || 'codegraph');
  const rightText = grade === 'N/A' ? 'N/A' : `${grade} (${Math.round(score)}/100)`;
  const safeRight = escapeXml(rightText);
  const color = gradeColorHex(grade);

  const labelWidth = Math.max(56, safeLabel.length * 7 + 16);
  const rightWidth = Math.max(52, safeRight.length * 7 + 16);
  const totalWidth = labelWidth + rightWidth;
  const height = style === 'for-the-badge' ? 28 : 20;
  const radius = style === 'flat-square' ? 0 : 3;
  const textY = style === 'for-the-badge' ? 18 : 14;
  const fontSize = style === 'for-the-badge' ? 11 : 11;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}" role="img" aria-label="${safeLabel}: ${safeRight}">
  <title>${safeLabel}: ${safeRight}</title>
  <clipPath id="r">
    <rect width="${totalWidth}" height="${height}" rx="${radius}" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="${height}" fill="#555"/>
    <rect x="${labelWidth}" width="${rightWidth}" height="${height}" fill="${color}"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="${fontSize}">
    <text x="${Math.round(labelWidth / 2)}" y="${textY}">${safeLabel}</text>
    <text x="${Math.round(labelWidth + rightWidth / 2)}" y="${textY}" font-weight="bold">${safeRight}</text>
  </g>
</svg>`;
}

export class BadgeExporterService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.ensureSchema();
  }

  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS quality_badges (
        id TEXT PRIMARY KEY,
        repo_id TEXT REFERENCES connected_repos(id) ON DELETE CASCADE,
        portfolio_id TEXT REFERENCES repo_portfolios(id) ON DELETE CASCADE,
        label TEXT NOT NULL DEFAULT 'codegraph',
        style TEXT NOT NULL DEFAULT 'flat' CHECK (style IN ('flat', 'flat-square', 'plastic', 'for-the-badge')),
        grade TEXT NOT NULL DEFAULT 'N/A' CHECK (grade IN ('A', 'B', 'C', 'D', 'F', 'N/A')),
        score INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
        svg_markup TEXT NOT NULL,
        markdown_snippet TEXT NOT NULL,
        html_snippet TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  generateAndSaveBadge(input: GenerateBadgeInput): QualityBadgeRecord {
    const label = (input.label ?? 'codegraph').trim() || 'codegraph';
    const style: BadgeStyle = input.style ?? 'flat';
    const score = Math.max(0, Math.min(100, Math.round(input.score)));
    const svgMarkup = renderBadgeSvg(label, input.grade, score, style);
    const id = randomUUID();
    const baseUrl = (input.baseUrl ?? 'http://localhost:4310').replace(/\/+$/, '');
    const badgeUrl = `${baseUrl}/api/easy/badges/${id}.svg`;
    const markdownSnippet = `[![${label}: ${input.grade}](${badgeUrl})](${baseUrl})`;
    const htmlSnippet = `<a href="${escapeHtml(baseUrl)}"><img src="${escapeHtml(badgeUrl)}" alt="${escapeHtml(label)}: ${escapeHtml(input.grade)} (${score}/100)" /></a>`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO quality_badges (
           id, repo_id, portfolio_id, label, style, grade, score,
           svg_markup, markdown_snippet, html_snippet, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.repoId ?? null,
        input.portfolioId ?? null,
        label,
        style,
        input.grade,
        score,
        svgMarkup,
        markdownSnippet,
        htmlSnippet,
        now,
        now,
      );

    return {
      id,
      repoId: input.repoId ?? null,
      portfolioId: input.portfolioId ?? null,
      label,
      style,
      grade: input.grade,
      score,
      svgMarkup,
      markdownSnippet,
      htmlSnippet,
      createdAt: now,
      updatedAt: now,
    };
  }

  getBadge(id: string): QualityBadgeRecord | null {
    const row = this.db
      .prepare('SELECT * FROM quality_badges WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapBadgeRow(row) : null;
  }

  listBadges(): QualityBadgeRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM quality_badges ORDER BY updated_at DESC LIMIT 100')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapBadgeRow(row));
  }

  exportMarkdownReport(report: ReportExportInput): string {
    const lines: string[] = [
      `# ${report.title} — CodeGraph Health Report`,
      '',
      `**Grade:** ${report.grade} (${report.score}/100)`,
      `**Headline:** ${report.headline}`,
      '',
      report.summaryText,
      '',
      '## Key Metrics',
      '',
      '| Metric | Value |',
      '| --- | --- |',
      `| Total Files | ${report.totalFiles} |`,
      `| Total Lines | ${report.totalLines} |`,
      `| Circular Dependencies | ${report.cycleCount} |`,
      `| Unused Files | ${report.unusedFileCount} |`,
      `| High-Risk Hotspots | ${report.highRiskCount} |`,
      `| Duplicate Blocks | ${report.duplicateCount} |`,
      '',
    ];

    if (report.actionItems && report.actionItems.length > 0) {
      lines.push('## Recommended Action Items', '');
      for (const item of report.actionItems) {
        lines.push(`- **[${item.priority.toUpperCase()}] ${item.title}** (${item.effortLabel})`);
        lines.push(`  ${item.plainEnglish}${item.filePath ? ` — \`${item.filePath}\`` : ''}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  exportHtmlReport(report: ReportExportInput): string {
    const color = gradeColorHex(report.grade);
    const itemsHtml = (report.actionItems ?? [])
      .map(
        (item) =>
          `<li><strong>[${escapeHtml(item.priority.toUpperCase())}] ${escapeHtml(item.title)}</strong> (${escapeHtml(item.effortLabel)})<br/><span>${escapeHtml(item.plainEnglish)}</span>${item.filePath ? ` <code>${escapeHtml(item.filePath)}</code>` : ''}</li>`,
      )
      .join('\n');

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.title)} — CodeGraph Health Report</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 860px; margin: 2rem auto; padding: 0 1rem; color: #1f2328; }
    .grade-pill { display: inline-block; padding: 0.25rem 0.75rem; border-radius: 999px; color: #fff; background: ${color}; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin: 1.5rem 0; }
    th, td { border: 1px solid #d0d7de; padding: 0.5rem 0.75rem; text-align: left; }
    th { background: #f6f8fa; }
  </style>
</head>
<body>
  <h1>${escapeHtml(report.title)} — CodeGraph Health Report</h1>
  <p><span class="grade-pill">Grade ${escapeHtml(report.grade)} (${report.score}/100)</span></p>
  <h2>${escapeHtml(report.headline)}</h2>
  <p>${escapeHtml(report.summaryText)}</p>
  <table>
    <thead><tr><th>Metric</th><th>Value</th></tr></thead>
    <tbody>
      <tr><td>Total Files</td><td>${report.totalFiles}</td></tr>
      <tr><td>Total Lines</td><td>${report.totalLines}</td></tr>
      <tr><td>Circular Dependencies</td><td>${report.cycleCount}</td></tr>
      <tr><td>Unused Files</td><td>${report.unusedFileCount}</td></tr>
      <tr><td>High-Risk Hotspots</td><td>${report.highRiskCount}</td></tr>
      <tr><td>Duplicate Blocks</td><td>${report.duplicateCount}</td></tr>
    </tbody>
  </table>
  ${itemsHtml ? `<h3>Recommended Action Items</h3><ul>${itemsHtml}</ul>` : ''}
</body>
</html>`;
  }

  private mapBadgeRow(row: Record<string, unknown>): QualityBadgeRecord {
    return {
      id: String(row.id),
      repoId: row.repo_id ? String(row.repo_id) : null,
      portfolioId: row.portfolio_id ? String(row.portfolio_id) : null,
      label: String(row.label ?? 'codegraph'),
      style: String(row.style ?? 'flat') as BadgeStyle,
      grade: String(row.grade ?? 'N/A') as GradeLetter | 'N/A',
      score: Number(row.score ?? 0),
      svgMarkup: String(row.svg_markup),
      markdownSnippet: String(row.markdown_snippet),
      htmlSnippet: String(row.html_snippet),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
