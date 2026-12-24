import type { DatabaseSync } from 'node:sqlite';

export function buildMarkdownReport(db: DatabaseSync, scanId: string, options: { orgName?: string; includeSecrets?: boolean } = {}): string {
  const scan = db.prepare('SELECT title, total_lines, files_scanned, created_at FROM scans WHERE id = ?').get(scanId) as Record<string, unknown> | undefined;
  const health = db.prepare(`SELECT score, grade, factors_json FROM scan_health WHERE scan_id = ? AND scope = 'project'`).get(scanId) as Record<string, unknown> | undefined;
  const actions = db.prepare('SELECT rank, title, reason, effort, impact, status FROM scan_actions WHERE scan_id = ? ORDER BY rank ASC LIMIT 20').all(scanId) as Array<Record<string, unknown>>;
  const cycles = db.prepare('SELECT COUNT(*) AS c FROM scan_cycles WHERE scan_id = ?').get(scanId) as { c?: number };
  const secrets = db.prepare(`SELECT COUNT(*) AS c FROM scan_secrets WHERE scan_id = ? AND status = 'open'`).get(scanId) as { c?: number };
  const risks = db.prepare('SELECT COUNT(*) AS c FROM scan_risks WHERE scan_id = ?').get(scanId) as { c?: number };
  const git = db.prepare('SELECT commit_count, author_count, bus_factor, momentum FROM git_repos WHERE scan_id = ?').get(scanId) as Record<string, unknown> | undefined;

  const lines: string[] = [
    `# CodeGraph Audit Report: ${String(scan?.title ?? scanId)}`,
    '',
    options.orgName ? `**Organization:** ${options.orgName}` : '',
    `**Generated:** ${new Date().toISOString()}`,
    `**Health Grade:** ${String(health?.grade ?? '-')} (${String(health?.score ?? 0)}/100)`,
    '',
    '## Summary',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Files Scanned | ${String(scan?.files_scanned ?? 0)} |`,
    `| Total Lines | ${String(scan?.total_lines ?? 0)} |`,
    `| Dependency Cycles | ${String(cycles?.c ?? 0)} |`,
    options.includeSecrets !== false ? `| Open Secrets (masked) | ${String(secrets?.c ?? 0)} |` : '',
    `| Code Risks | ${String(risks?.c ?? 0)} |`,
    git ? `| Commits / Contributors | ${String(git.commit_count)} / ${String(git.author_count)} |` : '',
    git ? `| Bus Factor / Momentum | ${String(git.bus_factor)} / ${String(git.momentum)} |` : '',
    '',
    '## Fix First Checklist',
    '',
  ].filter((l) => l !== '');

  if (actions.length === 0) {
    lines.push('No prioritized actions recorded for this scan.');
  } else {
    for (const a of actions) {
      const checked = a.status === 'done' ? 'x' : ' ';
      lines.push(`- [${checked}] **${String(a.title)}** (Effort: ${String(a.effort)}, Impact: P${String(a.impact)}) — ${String(a.reason)}`);
    }
  }

  lines.push('', '---', '*Generated locally by CodeGraph. Stars, forks, issues and pull requests are not available offline.*');
  return lines.join('\n') + '\n';
}

