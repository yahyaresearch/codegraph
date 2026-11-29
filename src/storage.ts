import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type {
  AnalysisRunRecord,
  DependencyEdge,
  ImportKind,
  ModuleNodeMetrics,
  RuleSeverity,
  RuleViolation,
  SnapshotReport,
} from './types.ts';

/**
 * Persists static analysis snapshots across commits so CI pipelines can track
 * LOC growth, complexity drift, newly introduced dependency cycles, and boundary violations.
 */
export class SnapshotStorage {
  private readonly db: DatabaseSync;

  constructor(dbPath: string = ':memory:') {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  public runMigration(sqlPath: string): void {
    const sql = readFileSync(sqlPath, 'utf8');
    this.db.exec(sql);
  }

  public close(): void {
    this.db.close();
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public saveSnapshot(report: SnapshotReport): void {
    this.transaction(() => {
      const r = report.run;
      this.db
        .prepare(
          `INSERT INTO analysis_runs (
             id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
             total_comment_lines, cycle_count, violation_count, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          r.id,
          r.projectName,
          r.commitSha,
          r.branchName,
          r.totalFiles,
          r.totalLogicalLoc,
          r.totalCommentLines,
          r.cycleCount,
          r.violationCount,
          r.createdAt,
        );

      const insertNode = this.db.prepare(
        `INSERT INTO module_nodes (
           id, run_id, file_path, layer_tag, logical_loc, comment_lines,
           cyclomatic_complexity, fan_in, fan_out, content_sha256
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const m of report.modules) {
        insertNode.run(
          randomUUID(),
          r.id,
          m.filePath,
          m.layerTag,
          m.logicalLoc,
          m.commentLines,
          m.cyclomaticComplexity,
          m.fanIn,
          m.fanOut,
          m.contentSha256,
        );
      }

      const insertEdge = this.db.prepare(
        `INSERT INTO dependency_edges (id, run_id, source_path, target_path, import_kind)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const e of report.edges) {
        insertEdge.run(randomUUID(), r.id, e.sourcePath, e.targetPath, e.importKind);
      }

      const insertCycle = this.db.prepare(
        'INSERT INTO detected_cycles (id, run_id, cycle_nodes_json, node_count) VALUES (?, ?, ?, ?)',
      );
      for (const cycle of report.cycles) {
        insertCycle.run(randomUUID(), r.id, JSON.stringify(cycle), cycle.length);
      }

      const insertViolation = this.db.prepare(
        `INSERT INTO rule_violations (id, run_id, rule_id, severity, source_path, target_path, message)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const v of report.violations) {
        insertViolation.run(randomUUID(), r.id, v.ruleId, v.severity, v.sourcePath, v.targetPath, v.message);
      }
    });
  }

  public loadSnapshot(runId: string): SnapshotReport | null {
    const runRow = this.db
      .prepare(
        `SELECT id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
                total_comment_lines, cycle_count, violation_count, created_at
         FROM analysis_runs WHERE id = ?`,
      )
      .get(runId) as Record<string, unknown> | undefined;

    if (!runRow) {
      return null;
    }

    const run: AnalysisRunRecord = {
      id: String(runRow.id),
      projectName: String(runRow.project_name),
      commitSha: String(runRow.commit_sha),
      branchName: String(runRow.branch_name),
      totalFiles: Number(runRow.total_files),
      totalLogicalLoc: Number(runRow.total_logical_loc),
      totalCommentLines: Number(runRow.total_comment_lines),
      cycleCount: Number(runRow.cycle_count),
      violationCount: Number(runRow.violation_count),
      createdAt: String(runRow.created_at),
    };

    const nodeRows = this.db
      .prepare(
        `SELECT file_path, layer_tag, logical_loc, comment_lines, cyclomatic_complexity, fan_in, fan_out, content_sha256
         FROM module_nodes WHERE run_id = ? ORDER BY file_path ASC`,
      )
      .all(runId) as Record<string, unknown>[];

    const modules: ModuleNodeMetrics[] = nodeRows.map((n) => ({
      filePath: String(n.file_path),
      layerTag: String(n.layer_tag),
      logicalLoc: Number(n.logical_loc),
      commentLines: Number(n.comment_lines),
      cyclomaticComplexity: Number(n.cyclomatic_complexity),
      fanIn: Number(n.fan_in),
      fanOut: Number(n.fan_out),
      contentSha256: String(n.content_sha256),
    }));

    const edgeRows = this.db
      .prepare('SELECT source_path, target_path, import_kind FROM dependency_edges WHERE run_id = ?')
      .all(runId) as Record<string, unknown>[];

    const edges: DependencyEdge[] = edgeRows.map((e) => ({
      sourcePath: String(e.source_path),
      targetPath: String(e.target_path),
      importKind: e.import_kind as ImportKind,
    }));

    const cycleRows = this.db
      .prepare('SELECT cycle_nodes_json FROM detected_cycles WHERE run_id = ?')
      .all(runId) as { cycle_nodes_json: string }[];
    const cycles = cycleRows.map((c) => JSON.parse(c.cycle_nodes_json) as string[]);

    const violationRows = this.db
      .prepare('SELECT rule_id, severity, source_path, target_path, message FROM rule_violations WHERE run_id = ?')
      .all(runId) as Record<string, unknown>[];

    const violations: RuleViolation[] = violationRows.map((v) => ({
      ruleId: String(v.rule_id),
      severity: v.severity as RuleSeverity,
      sourcePath: String(v.source_path),
      targetPath: v.target_path ? String(v.target_path) : null,
      message: String(v.message),
    }));

    return { run, modules, edges, cycles, violations };
  }

  public listRunsForProject(projectName: string): AnalysisRunRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
                total_comment_lines, cycle_count, violation_count, created_at
         FROM analysis_runs WHERE project_name = ? ORDER BY created_at ASC`,
      )
      .all(projectName) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      projectName: String(r.project_name),
      commitSha: String(r.commit_sha),
      branchName: String(r.branch_name),
      totalFiles: Number(r.total_files),
      totalLogicalLoc: Number(r.total_logical_loc),
      totalCommentLines: Number(r.total_comment_lines),
      cycleCount: Number(r.cycle_count),
      violationCount: Number(r.violation_count),
      createdAt: String(r.created_at),
    }));
  }
}

