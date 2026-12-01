import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type HealthGrade = 'A' | 'B' | 'C' | 'D' | 'F';
export type ActionPriority = 'high' | 'medium' | 'low';

export interface HealthIssueSeed {
  category: string;
  title: string;
  plainEnglish: string;
  filePath?: string;
  lineNumber?: number;
  priority: ActionPriority;
  effortLabel?: string;
}

export interface HealthGradeInput {
  totalFiles: number;
  totalLines: number;
  cycleCount: number;
  unusedFiles: string[];
  highRiskFiles: Array<{ path: string; reason: string; score?: number }>;
  duplicateBlocks: Array<{ fileA: string; fileB: string; lines: number }>;
  ruleViolations?: Array<{ ruleName: string; message: string; filePath: string; line?: number; severity?: string }>;
  avgMaintainability?: number;
}

export interface HealthSummaryRecord {
  id: string;
  run_id: string;
  repo_id: string | null;
  grade: HealthGrade;
  numeric_score: number;
  headline: string;
  summary_text: string;
  total_files: number;
  total_lines: number;
  cycle_count: number;
  unused_file_count: number;
  high_risk_count: number;
  duplicate_count: number;
  unused_files: string[];
  created_at: string;
}

export interface ActionItemRecord {
  id: string;
  run_id: string;
  repo_id: string | null;
  priority: ActionPriority;
  category: string;
  title: string;
  plain_english: string;
  file_path: string;
  line_number: number;
  effort_label: string;
  completed: boolean;
  created_at: string;
  updated_at: string;
}

export interface ComputedHealthReport {
  grade: HealthGrade;
  numericScore: number;
  headline: string;
  summaryText: string;
  unusedFiles: string[];
  actionItems: HealthIssueSeed[];
  metrics: {
    totalFiles: number;
    totalLines: number;
    cycleCount: number;
    unusedFileCount: number;
    highRiskCount: number;
    duplicateCount: number;
  };
}

export function scoreToGrade(score: number): HealthGrade {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

export function computeHealthReport(input: HealthGradeInput): ComputedHealthReport {
  const totalFiles = Math.max(0, input.totalFiles);
  const totalLines = Math.max(0, input.totalLines);
  const cycleCount = Math.max(0, input.cycleCount);
  const unusedFiles = Array.from(new Set(input.unusedFiles));
  const unusedFileCount = unusedFiles.length;
  const highRiskCount = input.highRiskFiles.length;
  const duplicateCount = input.duplicateBlocks.length;
  const violationCount = input.ruleViolations?.length ?? 0;

  // Start from 100 and deduct weighted penalties
  let score = 100;
  score -= Math.min(35, cycleCount * 12);
  score -= Math.min(20, unusedFileCount * 3);
  score -= Math.min(25, highRiskCount * 5);
  score -= Math.min(15, duplicateCount * 3);
  score -= Math.min(15, violationCount * 2);

  if (typeof input.avgMaintainability === 'number' && input.avgMaintainability < 65) {
    score -= Math.min(15, Math.round((65 - input.avgMaintainability) * 0.4));
  }

  const numericScore = Math.max(0, Math.min(100, Math.round(score)));
  const grade = scoreToGrade(numericScore);

  const actionItems: HealthIssueSeed[] = [];

  if (cycleCount > 0) {
    actionItems.push({
      category: 'architecture',
      priority: 'high',
      title: `Break ${cycleCount} circular ${cycleCount === 1 ? 'dependency' : 'dependencies'}`,
      plainEnglish:
        'Some files import each other in a loop. This makes code harder to test, bundle, and safely refactor. Extract shared types or helpers into a separate file.',
      effortLabel: cycleCount > 2 ? '45 min' : '20 min',
    });
  }

  for (const risk of input.highRiskFiles.slice(0, 4)) {
    actionItems.push({
      category: 'complexity',
      priority: 'high',
      title: `Simplify ${risk.path.split(/[\\/]/).pop() ?? risk.path}`,
      plainEnglish: `${risk.reason}. Splitting large functions into smaller, single-purpose helpers will make this file much easier to maintain.`,
      filePath: risk.path,
      effortLabel: '30 min',
    });
  }

  if (unusedFileCount > 0) {
    const sample = unusedFiles.slice(0, 3).join(', ');
    actionItems.push({
      category: 'cleanup',
      priority: unusedFileCount >= 5 ? 'medium' : 'low',
      title: `Review ${unusedFileCount} unused ${unusedFileCount === 1 ? 'file' : 'files'}`,
      plainEnglish: `These files are not imported anywhere else (${sample}${unusedFileCount > 3 ? ', ...' : ''}). If they are no longer needed, deleting them reduces clutter.`,
      filePath: unusedFiles[0] ?? '',
      effortLabel: '10 min',
    });
  }

  for (const dup of input.duplicateBlocks.slice(0, 3)) {
    actionItems.push({
      category: 'duplication',
      priority: 'medium',
      title: `Merge repeated code (${dup.lines} lines)`,
      plainEnglish: `Similar logic appears in both ${dup.fileA} and ${dup.fileB}. Moving it into a shared utility function prevents bugs from being fixed in only one place.`,
      filePath: dup.fileA,
      effortLabel: '15 min',
    });
  }

  for (const v of (input.ruleViolations ?? []).slice(0, 3)) {
    actionItems.push({
      category: 'rules',
      priority: v.severity === 'ERROR' ? 'high' : 'medium',
      title: `Fix ${v.ruleName}`,
      plainEnglish: v.message,
      filePath: v.filePath,
      lineNumber: v.line ?? 0,
      effortLabel: '10 min',
    });
  }

  const headline = buildHeadline(grade, cycleCount, highRiskCount, unusedFileCount);
  const summaryText = buildSummaryText(grade, totalFiles, totalLines, cycleCount, unusedFileCount, highRiskCount, duplicateCount);

  return {
    grade,
    numericScore,
    headline,
    summaryText,
    unusedFiles,
    actionItems,
    metrics: {
      totalFiles,
      totalLines,
      cycleCount,
      unusedFileCount,
      highRiskCount,
      duplicateCount,
    },
  };
}

function buildHeadline(grade: HealthGrade, cycles: number, highRisk: number, unused: number): string {
  if (grade === 'A') {
    return 'Your codebase is clean, modular, and easy to maintain.';
  }
  if (grade === 'B') {
    return 'Solid foundation with a few quick wins to polish.';
  }
  if (cycles > 0) {
    return 'Circular dependencies are tangling your project structure.';
  }
  if (highRisk > 0) {
    return 'Several complex files need simplification to stay healthy.';
  }
  if (unused > 0) {
    return 'Unused files and minor issues are adding unnecessary weight.';
  }
  return 'Code health needs attention before adding major features.';
}

function buildSummaryText(
  grade: HealthGrade,
  files: number,
  lines: number,
  cycles: number,
  unused: number,
  highRisk: number,
  duplicates: number,
): string {
  const parts: string[] = [
    `Scanned ${files} ${files === 1 ? 'file' : 'files'} (${lines.toLocaleString('en-US')} lines) and assigned Grade ${grade}.`,
  ];
  if (cycles === 0) {
    parts.push('No circular dependencies were found.');
  } else {
    parts.push(`Found ${cycles} circular ${cycles === 1 ? 'dependency' : 'dependencies'} that should be untangled.`);
  }
  if (highRisk > 0) {
    parts.push(`${highRisk} ${highRisk === 1 ? 'file has' : 'files have'} high complexity or coupling.`);
  }
  if (unused > 0) {
    parts.push(`${unused} ${unused === 1 ? 'file appears' : 'files appear'} unused.`);
  }
  if (duplicates > 0) {
    parts.push(`Detected ${duplicates} repeated code ${duplicates === 1 ? 'block' : 'blocks'}.`);
  }
  return parts.join(' ');
}

export class HealthGraderService {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  gradeAndPersist(runId: string, repoId: string | null, input: HealthGradeInput): {
    summary: HealthSummaryRecord;
    actionItems: ActionItemRecord[];
  } {
    const report = computeHealthReport(input);
    const now = new Date().toISOString();
    const summaryId = randomUUID();

    this.db
      .prepare(
        `INSERT INTO health_summaries (
          id, run_id, repo_id, grade, numeric_score, headline, summary_text,
          total_files, total_lines, cycle_count, unused_file_count,
          high_risk_count, duplicate_count, unused_files_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          repo_id = excluded.repo_id,
          grade = excluded.grade,
          numeric_score = excluded.numeric_score,
          headline = excluded.headline,
          summary_text = excluded.summary_text,
          total_files = excluded.total_files,
          total_lines = excluded.total_lines,
          cycle_count = excluded.cycle_count,
          unused_file_count = excluded.unused_file_count,
          high_risk_count = excluded.high_risk_count,
          duplicate_count = excluded.duplicate_count,
          unused_files_json = excluded.unused_files_json`,
      )
      .run(
        summaryId,
        runId,
        repoId,
        report.grade,
        report.numericScore,
        report.headline,
        report.summaryText,
        report.metrics.totalFiles,
        report.metrics.totalLines,
        report.metrics.cycleCount,
        report.metrics.unusedFileCount,
        report.metrics.highRiskCount,
        report.metrics.duplicateCount,
        JSON.stringify(report.unusedFiles),
        now,
      );

    this.db.prepare('DELETE FROM action_items WHERE run_id = ?').run(runId);

    const insertItem = this.db.prepare(
      `INSERT INTO action_items (
        id, run_id, repo_id, priority, category, title, plain_english,
        file_path, line_number, effort_label, completed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    );

    const actionItems: ActionItemRecord[] = [];
    for (const item of report.actionItems) {
      const id = randomUUID();
      insertItem.run(
        id,
        runId,
        repoId,
        item.priority,
        item.category,
        item.title,
        item.plainEnglish,
        item.filePath ?? '',
        item.lineNumber ?? 0,
        item.effortLabel ?? '10 min',
        now,
        now,
      );
      actionItems.push({
        id,
        run_id: runId,
        repo_id: repoId,
        priority: item.priority,
        category: item.category,
        title: item.title,
        plain_english: item.plainEnglish,
        file_path: item.filePath ?? '',
        line_number: item.lineNumber ?? 0,
        effort_label: item.effortLabel ?? '10 min',
        completed: false,
        created_at: now,
        updated_at: now,
      });
    }

    if (repoId) {
      this.db
        .prepare(
          `UPDATE connected_repos
           SET last_run_id = ?, last_grade = ?, last_score = ?, status = 'ready', error_message = '', updated_at = ?
           WHERE id = ?`,
        )
        .run(runId, report.grade, report.numericScore, now, repoId);
    }

    const summary = this.getSummaryRow(runId)!;
    return { summary, actionItems };
  }

  getHealthByRunId(runId: string): {
    summary: HealthSummaryRecord | null;
    actionItems: ActionItemRecord[];
  } {
    const summary = this.getSummaryRow(runId);
    if (!summary) {
      return { summary: null, actionItems: [] };
    }
    const rows = this.db
      .prepare(
        `SELECT id, run_id, repo_id, priority, category, title, plain_english,
                file_path, line_number, effort_label, completed, created_at, updated_at
         FROM action_items
         WHERE run_id = ?
         ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, created_at ASC`,
      )
      .all(runId) as Array<Record<string, unknown>>;

    const actionItems: ActionItemRecord[] = rows.map((r) => ({
      id: String(r.id),
      run_id: String(r.run_id),
      repo_id: r.repo_id ? String(r.repo_id) : null,
      priority: String(r.priority) as ActionPriority,
      category: String(r.category),
      title: String(r.title),
      plain_english: String(r.plain_english),
      file_path: String(r.file_path ?? ''),
      line_number: Number(r.line_number ?? 0),
      effort_label: String(r.effort_label ?? '10 min'),
      completed: Number(r.completed) === 1,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));

    return { summary, actionItems };
  }

  toggleActionItem(itemId: string, completed: boolean): ActionItemRecord | null {
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE action_items SET completed = ?, updated_at = ? WHERE id = ?')
      .run(completed ? 1 : 0, now, itemId);
    if (res.changes === 0) return null;

    const r = this.db
      .prepare(
        `SELECT id, run_id, repo_id, priority, category, title, plain_english,
                file_path, line_number, effort_label, completed, created_at, updated_at
         FROM action_items WHERE id = ?`,
      )
      .get(itemId) as Record<string, unknown> | undefined;
    if (!r) return null;

    return {
      id: String(r.id),
      run_id: String(r.run_id),
      repo_id: r.repo_id ? String(r.repo_id) : null,
      priority: String(r.priority) as ActionPriority,
      category: String(r.category),
      title: String(r.title),
      plain_english: String(r.plain_english),
      file_path: String(r.file_path ?? ''),
      line_number: Number(r.line_number ?? 0),
      effort_label: String(r.effort_label ?? '10 min'),
      completed: Number(r.completed) === 1,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    };
  }

  listRecentHealthSummaries(limit = 20): HealthSummaryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, run_id, repo_id, grade, numeric_score, headline, summary_text,
                total_files, total_lines, cycle_count, unused_file_count,
                high_risk_count, duplicate_count, unused_files_json, created_at
         FROM health_summaries
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapSummaryRow(r));
  }

  private getSummaryRow(runId: string): HealthSummaryRecord | null {
    const r = this.db
      .prepare(
        `SELECT id, run_id, repo_id, grade, numeric_score, headline, summary_text,
                total_files, total_lines, cycle_count, unused_file_count,
                high_risk_count, duplicate_count, unused_files_json, created_at
         FROM health_summaries WHERE run_id = ?`,
      )
      .get(runId) as Record<string, unknown> | undefined;
    return r ? this.mapSummaryRow(r) : null;
  }

  private mapSummaryRow(r: Record<string, unknown>): HealthSummaryRecord {
    let unusedFiles: string[] = [];
    try {
      const parsed = JSON.parse(String(r.unused_files_json ?? '[]'));
      if (Array.isArray(parsed)) {
        unusedFiles = parsed.map(String);
      }
    } catch {
      unusedFiles = [];
    }
    return {
      id: String(r.id),
      run_id: String(r.run_id),
      repo_id: r.repo_id ? String(r.repo_id) : null,
      grade: String(r.grade) as HealthGrade,
      numeric_score: Number(r.numeric_score),
      headline: String(r.headline),
      summary_text: String(r.summary_text),
      total_files: Number(r.total_files),
      total_lines: Number(r.total_lines),
      cycle_count: Number(r.cycle_count),
      unused_file_count: Number(r.unused_file_count),
      high_risk_count: Number(r.high_risk_count),
      duplicate_count: Number(r.duplicate_count),
      unused_files: unusedFiles,
      created_at: String(r.created_at),
    };
  }
}
