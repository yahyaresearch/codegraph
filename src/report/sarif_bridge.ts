import type { DatabaseSync } from 'node:sqlite';
import { buildSarifReport } from '../rules/sarif_exporter.ts';
import type { EnhancedRuleViolation, ExtendedRuleSeverity, SnapshotReport } from '../types.ts';

function mapSeverity(sev: string): ExtendedRuleSeverity {
  const s = sev.toLowerCase();
  if (s === 'critical' || s === 'high' || s === 'error') return 'ERROR';
  if (s === 'medium' || s === 'warn' || s === 'warning') return 'WARN';
  return 'INFO';
}

export function buildSarifFromScan(db: DatabaseSync, scanId: string, options: { includeSecrets?: boolean } = {}): Record<string, unknown> {
  const scan = db.prepare('SELECT id, title, created_at, total_lines, files_scanned FROM scans WHERE id = ?').get(scanId) as Record<string, unknown> | undefined;
  const violations: EnhancedRuleViolation[] = [];

  if (options.includeSecrets !== false) {
    const secrets = db
      .prepare(`SELECT file_path, line, rule_id, rule_name, severity, masked_value, remediation FROM scan_secrets WHERE scan_id = ? AND status = 'open'`)
      .all(scanId) as Array<Record<string, unknown>>;
    for (const s of secrets) {
      violations.push({
        ruleId: `CG_SECRET_${String(s.rule_id)}`,
        ruleName: String(s.rule_name ?? s.rule_id),
        category: 'security',
        severity: mapSeverity(String(s.severity ?? 'high')),
        sourcePath: String(s.file_path ?? ''),
        targetPath: null,
        lineNumber: Math.max(1, Number(s.line ?? 1)),
        columnNumber: 1,
        symbolName: null,
        message: `Possible hardcoded secret (${String(s.masked_value ?? 'masked')}).`,
        remediation: String(s.remediation ?? 'Move secret into an environment variable or vault and rotate it.'),
      });
    }
  }

  const risks = db
    .prepare('SELECT file_path, line, rule_id, severity, category, message, fix_hint FROM scan_risks WHERE scan_id = ?')
    .all(scanId) as Array<Record<string, unknown>>;
  for (const r of risks) {
    violations.push({
      ruleId: `CG_RISK_${String(r.rule_id)}`,
      ruleName: String(r.rule_id),
      category: 'security',
      severity: mapSeverity(String(r.severity ?? 'medium')),
      sourcePath: String(r.file_path ?? ''),
      targetPath: null,
      lineNumber: Math.max(1, Number(r.line ?? 1)),
      columnNumber: 1,
      symbolName: null,
      message: String(r.message ?? ''),
      remediation: String(r.fix_hint ?? 'Review this risk pattern and refactor safely.'),
    });
  }

  const cycles = db.prepare('SELECT cycle_id, severity, paths_json FROM scan_cycles WHERE scan_id = ?').all(scanId) as Array<Record<string, unknown>>;
  for (const c of cycles) {
    let paths: string[] = [];
    try { paths = JSON.parse(String(c.paths_json ?? '[]')); } catch { paths = []; }
    if (paths.length === 0) continue;
    violations.push({
      ruleId: 'CG_ARCH_CYCLE',
      ruleName: 'Circular Dependency',
      category: 'architecture',
      severity: mapSeverity(String(c.severity ?? 'medium')),
      sourcePath: paths[0],
      targetPath: paths[1] ?? null,
      lineNumber: 1,
      columnNumber: 1,
      symbolName: null,
      message: `Circular import chain detected (${paths.length} modules): ${paths.join(' -> ')}`,
      remediation: 'Extract shared types or helpers into a leaf module to break the cycle.',
    });
  }

  const dead = db.prepare(`SELECT path, symbol, kind, line, reason FROM scan_dead_code WHERE scan_id = ? AND confidence = 'high' LIMIT 250`).all(scanId) as Array<Record<string, unknown>>;
  for (const d of dead) {
    violations.push({
      ruleId: 'CG_DEAD_CODE',
      ruleName: 'Unused Code Candidate',
      category: 'maintainability',
      severity: 'INFO',
      sourcePath: String(d.path ?? ''),
      targetPath: null,
      lineNumber: Math.max(1, Number(d.line ?? 1)),
      columnNumber: 1,
      symbolName: d.symbol ? String(d.symbol) : null,
      message: `${String(d.kind)} "${String(d.symbol ?? d.path)}" appears unused: ${String(d.reason ?? '')}`,
      remediation: 'Verify no dynamic references exist, then remove dead code.',
    });
  }

  const snapshot = {
    project: String(scan?.title ?? scanId),
    commitSha: 'local-scan',
    branch: 'local',
    createdAt: String(scan?.created_at ?? new Date().toISOString()),
    totalFiles: Number(scan?.files_scanned ?? 0),
    totalLines: Number(scan?.total_lines ?? 0),
  } as unknown as SnapshotReport;

  return buildSarifReport(snapshot, violations, { toolVersion: '0.4.0', includeInfo: true }) as unknown as Record<string, unknown>;
}

