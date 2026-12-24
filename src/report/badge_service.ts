import type { DatabaseSync } from 'node:sqlite';
import { renderBadgeSvg, type BadgeStyle } from '../query/badge_exporter.ts';
import type { GradeLetter } from '../query/portfolio_manager.ts';

export type BadgeKind = 'grade' | 'health' | 'secrets';

export function buildBadgeSvgForScan(
  db: DatabaseSync,
  scanId: string,
  kind: BadgeKind = 'grade',
  style: BadgeStyle = 'flat',
): string {
  const health = db.prepare(`SELECT score, grade FROM scan_health WHERE scan_id = ? AND scope = 'project'`).get(scanId) as { score?: number; grade?: string } | undefined;
  const secrets = db.prepare(`SELECT COUNT(*) AS c FROM scan_secrets WHERE scan_id = ? AND status = 'open'`).get(scanId) as { c?: number };

  const score = Number(health?.score ?? 0);
  const rawGrade = String(health?.grade ?? 'N/A');
  const grade: GradeLetter | 'N/A' = ['A', 'B', 'C', 'D', 'F'].includes(rawGrade) ? (rawGrade as GradeLetter) : 'N/A';

  if (kind === 'secrets') {
    const count = Number(secrets?.c ?? 0);
    const secGrade: GradeLetter = count === 0 ? 'A' : count <= 2 ? 'C' : 'F';
    return renderBadgeSvg('Secrets', secGrade, count, style);
  }
  if (kind === 'health') {
    return renderBadgeSvg('Health Score', grade, score, style);
  }
  return renderBadgeSvg('CodeGraph Grade', grade, score, style);
}
