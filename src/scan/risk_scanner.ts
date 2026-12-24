import type { FileKind } from './file_classifier.ts';
import { RISK_RULES, type RiskSeverity } from './risk_rules.ts';

export interface RiskFinding {
  filePath: string;
  line: number;
  language: string;
  ruleId: string;
  severity: RiskSeverity;
  category: string;
  message: string;
  fixHint: string;
  snippet: string;
}

function lowerSeverity(sev: RiskSeverity): RiskSeverity {
  if (sev === 'critical') return 'high';
  if (sev === 'high') return 'medium';
  return 'low';
}

function isCommentOnlyLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('--');
}

export function scanFileForRisks(
  filePath: string,
  content: string,
  languageId: string,
  fileKind: FileKind,
): RiskFinding[] {
  if (fileKind === 'binary' || fileKind === 'vendor' || fileKind === 'docs') return [];

  const applicableRules = RISK_RULES.filter(
    (r) => r.languages === '*' || r.languages.includes(languageId),
  );
  if (applicableRules.length === 0) return [];

  const lines = content.split(/\r?\n/);
  const findings: RiskFinding[] = [];
  const seen = new Set<string>();
  const isTest = fileKind === 'test';

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (lineText.length > 1500 || isCommentOnlyLine(lineText)) continue;

    for (const rule of applicableRules) {
      if (!rule.regex.test(lineText)) continue;
      const dedupeKey = `${rule.id}:${i + 1}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length, i + 2);
      const snippet = lines.slice(start, end).join('\n').slice(0, 400);

      findings.push({
        filePath,
        line: i + 1,
        language: languageId,
        ruleId: rule.id,
        severity: isTest ? lowerSeverity(rule.severity) : rule.severity,
        category: rule.category,
        message: rule.message,
        fixHint: rule.fixHint,
        snippet,
      });
    }
  }

  return findings;
}

export function countRisksByCategory(findings: RiskFinding[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of findings) {
    counts[f.category] = (counts[f.category] ?? 0) + 1;
  }
  return counts;
}

