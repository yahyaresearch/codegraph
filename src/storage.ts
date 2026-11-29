import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AnalysisRunRecord,
  CallKind,
  CallReference,
  CustomRuleRecord,
  DependencyEdge,
  ExtendedRuleSeverity,
  HalsteadMetrics,
  ImportKind,
  MaintainabilityGrade,
  ModuleNodeMetrics,
  RuleCategory,
  RuleSeverity,
  RuleViolation,
  SarifExportRecord,
  SarifLog,
  SnapshotReport,
  SymbolDefinition,
  SymbolKind,
} from './types.ts';

export interface ExtendedSnapshotArtifacts {
  symbols: SymbolDefinition[];
  callReferences: CallReference[];
  halsteadByFile: HalsteadMetrics[];
  latestSarif: SarifExportRecord | null;
}

/**
 * Persists static analysis snapshots across commits so CI pipelines can track
 * LOC growth, complexity drift, newly introduced dependency cycles, symbol graphs,
 * Halstead maintainability metrics, SARIF v2.1.0 exports, and custom policy rules.
 */
export class SnapshotStorage {
  private readonly db: DatabaseSync;

  constructor(dbPath: string = ':memory:') {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
  }

  public runMigration(sqlPath: string): void {
    this.db.exec(readFileSync(sqlPath, 'utf8'));
  }

  /** Executes all `.sql` migration files in `migrationsDir` in lexicographical order. */
  public runMigrationsDir(migrationsDir: string): string[] {
    const files = readdirSync(migrationsDir).filter((n) => n.endsWith('.sql')).sort();
    for (const file of files) {
      this.runMigration(join(migrationsDir, file));
    }
    return files;
  }

  public hasTable(tableName: string): boolean {
    const row = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName) as { name?: string } | undefined;
    return Boolean(row?.name);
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
          `INSERT INTO analysis_runs (id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
             total_comment_lines, cycle_count, violation_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          r.id, r.projectName, r.commitSha, r.branchName, r.totalFiles,
          r.totalLogicalLoc, r.totalCommentLines, r.cycleCount, r.violationCount, r.createdAt,
        );

      const insertNode = this.db.prepare(
        `INSERT INTO module_nodes (id, run_id, file_path, layer_tag, logical_loc, comment_lines,
           cyclomatic_complexity, fan_in, fan_out, content_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const m of report.modules) {
        insertNode.run(
          randomUUID(), r.id, m.filePath, m.layerTag, m.logicalLoc,
          m.commentLines, m.cyclomaticComplexity, m.fanIn, m.fanOut, m.contentSha256,
        );
      }

      const insertEdge = this.db.prepare(
        'INSERT INTO dependency_edges (id, run_id, source_path, target_path, import_kind) VALUES (?, ?, ?, ?, ?)',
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
        'INSERT INTO rule_violations (id, run_id, rule_id, severity, source_path, target_path, message) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      for (const v of report.violations) {
        insertViolation.run(randomUUID(), r.id, v.ruleId, v.severity, v.sourcePath, v.targetPath, v.message);
      }
    });
  }

  /** Persists migration-002 extended pipeline artifacts linked to an already-saved `runId`. */
  public saveExtendedArtifacts(params: {
    runId: string;
    symbols: SymbolDefinition[];
    callReferences: CallReference[];
    halsteadByFile: HalsteadMetrics[];
    sarif?: SarifLog;
  }): SarifExportRecord | null {
    if (!this.hasTable('symbol_definitions')) return null;

    let sarifRecord: SarifExportRecord | null = null;
    this.transaction(() => {
      const insertSym = this.db.prepare(
        `INSERT INTO symbol_definitions (id, run_id, file_path, symbol_name, symbol_kind, parent_symbol,
           is_exported, has_jsdoc, line_number, end_line_number, param_count, signature_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const s of params.symbols) {
        insertSym.run(
          randomUUID(), params.runId, s.filePath, s.symbolName, s.symbolKind, s.parentSymbol,
          s.isExported ? 1 : 0, s.hasJsdoc ? 1 : 0, s.lineNumber, s.endLineNumber, s.paramCount, s.signatureText,
        );
      }

      if (this.hasTable('call_references')) {
        const insertCall = this.db.prepare(
          `INSERT INTO call_references (id, run_id, source_path, caller_symbol, callee_name, target_path, line_number, call_kind)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const c of params.callReferences) {
          insertCall.run(randomUUID(), params.runId, c.sourcePath, c.callerSymbol, c.calleeName, c.targetPath, c.lineNumber, c.callKind);
        }
      }

      if (this.hasTable('module_halstead_metrics')) {
        const insertH = this.db.prepare(
          `INSERT INTO module_halstead_metrics (id, run_id, file_path, distinct_operators, distinct_operands, total_operators,
             total_operands, vocabulary, program_length, volume, difficulty, effort, estimated_bugs, maintainability_index, grade)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const h of params.halsteadByFile) {
          insertH.run(
            randomUUID(), params.runId, h.filePath, h.distinctOperators, h.distinctOperands, h.totalOperators,
            h.totalOperands, h.vocabulary, h.programLength, h.volume, h.difficulty, h.effort,
            h.estimatedBugs, h.maintainabilityIndex, h.grade,
          );
        }
      }

      if (params.sarif && this.hasTable('sarif_exports')) {
        const run = params.sarif.runs[0];
        const results = run?.results ?? [];
        const errorCount = results.filter((r) => r.level === 'error').length;
        const warningCount = results.filter((r) => r.level === 'warning').length;
        const id = randomUUID();
        const createdAt = new Date().toISOString();
        const toolName = run?.tool?.driver?.name ?? 'CodeGraph';
        const toolVersion = run?.tool?.driver?.semanticVersion ?? '0.2.0';

        this.db
          .prepare(
            `INSERT INTO sarif_exports (id, run_id, schema_version, tool_name, tool_version,
               result_count, error_count, warning_count, sarif_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(id, params.runId, params.sarif.version, toolName, toolVersion, results.length, errorCount, warningCount, JSON.stringify(params.sarif), createdAt);

        sarifRecord = {
          id, runId: params.runId, schemaVersion: params.sarif.version, toolName, toolVersion,
          resultCount: results.length, errorCount, warningCount, sarif: params.sarif, createdAt,
        };
      }
    });

    return sarifRecord;
  }

  public loadExtendedArtifacts(runId: string): ExtendedSnapshotArtifacts {
    const symbols = this.hasTable('symbol_definitions')
      ? (this.db
          .prepare(
            `SELECT file_path, symbol_name, symbol_kind, parent_symbol, is_exported, has_jsdoc,
                    line_number, end_line_number, param_count, signature_text
             FROM symbol_definitions WHERE run_id = ? ORDER BY file_path ASC, line_number ASC`,
          )
          .all(runId) as Record<string, unknown>[]).map(mapSymbolRow)
      : [];

    const callReferences = this.hasTable('call_references')
      ? (this.db
          .prepare(
            `SELECT source_path, caller_symbol, callee_name, target_path, line_number, call_kind
             FROM call_references WHERE run_id = ? ORDER BY source_path ASC, line_number ASC`,
          )
          .all(runId) as Record<string, unknown>[]).map((r) => ({
          sourcePath: String(r.source_path),
          callerSymbol: r.caller_symbol ? String(r.caller_symbol) : null,
          calleeName: String(r.callee_name),
          targetPath: r.target_path ? String(r.target_path) : null,
          lineNumber: Number(r.line_number),
          callKind: r.call_kind as CallKind,
        }))
      : [];

    const halsteadByFile = this.hasTable('module_halstead_metrics')
      ? (this.db
          .prepare(
            `SELECT file_path, distinct_operators, distinct_operands, total_operators, total_operands,
                    vocabulary, program_length, volume, difficulty, effort, estimated_bugs,
                    maintainability_index, grade
             FROM module_halstead_metrics WHERE run_id = ? ORDER BY file_path ASC`,
          )
          .all(runId) as Record<string, unknown>[]).map(mapHalsteadRow)
      : [];

    let latestSarif: SarifExportRecord | null = null;
    if (this.hasTable('sarif_exports')) {
      const sRow = this.db
        .prepare(
          `SELECT id, run_id, schema_version, tool_name, tool_version, result_count,
                  error_count, warning_count, sarif_json, created_at
           FROM sarif_exports WHERE run_id = ? ORDER BY created_at DESC LIMIT 1`,
        )
        .get(runId) as Record<string, unknown> | undefined;
      if (sRow) {
        latestSarif = {
          id: String(sRow.id),
          runId: String(sRow.run_id),
          schemaVersion: String(sRow.schema_version),
          toolName: String(sRow.tool_name),
          toolVersion: String(sRow.tool_version),
          resultCount: Number(sRow.result_count),
          errorCount: Number(sRow.error_count),
          warningCount: Number(sRow.warning_count),
          sarif: JSON.parse(String(sRow.sarif_json)) as SarifLog,
          createdAt: String(sRow.created_at),
        };
      }
    }

    return { symbols, callReferences, halsteadByFile, latestSarif };
  }

  public upsertCustomRule(rule: {
    ruleId: string;
    name: string;
    category: RuleCategory;
    severity: ExtendedRuleSeverity;
    enabled: boolean;
    config: Record<string, unknown>;
    description: string;
  }): CustomRuleRecord {
    if (!this.hasTable('custom_rules')) {
      throw new Error('custom_rules table is not migrated; run migration 002_sarif_impact.sql first');
    }
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT id, created_at FROM custom_rules WHERE rule_id = ?').get(rule.ruleId) as
      | { id?: string; created_at?: string }
      | undefined;
    const id = existing?.id ?? randomUUID();
    const createdAt = existing?.created_at ?? now;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE custom_rules SET name = ?, category = ?, severity = ?, enabled = ?, config_json = ?, description = ?, updated_at = ?
           WHERE rule_id = ?`,
        )
        .run(rule.name, rule.category, rule.severity, rule.enabled ? 1 : 0, JSON.stringify(rule.config), rule.description, now, rule.ruleId);
    } else {
      this.db
        .prepare(
          `INSERT INTO custom_rules (id, rule_id, name, category, severity, enabled, config_json, description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, rule.ruleId, rule.name, rule.category, rule.severity, rule.enabled ? 1 : 0, JSON.stringify(rule.config), rule.description, createdAt, now);
    }

    return { ...rule, id, createdAt, updatedAt: now };
  }

  public listCustomRules(): CustomRuleRecord[] {
    if (!this.hasTable('custom_rules')) return [];
    const rows = this.db
      .prepare(
        'SELECT id, rule_id, name, category, severity, enabled, config_json, description, created_at, updated_at FROM custom_rules ORDER BY rule_id ASC',
      )
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      ruleId: String(r.rule_id),
      name: String(r.name),
      category: String(r.category) as RuleCategory,
      severity: String(r.severity) as ExtendedRuleSeverity,
      enabled: Number(r.enabled) === 1,
      config: JSON.parse(String(r.config_json)) as Record<string, unknown>,
      description: String(r.description),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public loadSnapshot(runId: string): SnapshotReport | null {
    const runRow = this.db
      .prepare(
        `SELECT id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
                total_comment_lines, cycle_count, violation_count, created_at FROM analysis_runs WHERE id = ?`,
      )
      .get(runId) as Record<string, unknown> | undefined;
    if (!runRow) return null;

    const modules: ModuleNodeMetrics[] = (
      this.db
        .prepare(
          `SELECT file_path, layer_tag, logical_loc, comment_lines, cyclomatic_complexity, fan_in, fan_out, content_sha256
           FROM module_nodes WHERE run_id = ? ORDER BY file_path ASC`,
        )
        .all(runId) as Record<string, unknown>[]
    ).map((n) => ({
      filePath: String(n.file_path),
      layerTag: String(n.layer_tag),
      logicalLoc: Number(n.logical_loc),
      commentLines: Number(n.comment_lines),
      cyclomaticComplexity: Number(n.cyclomatic_complexity),
      fanIn: Number(n.fan_in),
      fanOut: Number(n.fan_out),
      contentSha256: String(n.content_sha256),
    }));

    const edges: DependencyEdge[] = (
      this.db.prepare('SELECT source_path, target_path, import_kind FROM dependency_edges WHERE run_id = ?').all(runId) as Record<string, unknown>[]
    ).map((e) => ({
      sourcePath: String(e.source_path),
      targetPath: String(e.target_path),
      importKind: e.import_kind as ImportKind,
    }));

    const cycles = (
      this.db.prepare('SELECT cycle_nodes_json FROM detected_cycles WHERE run_id = ?').all(runId) as { cycle_nodes_json: string }[]
    ).map((c) => JSON.parse(c.cycle_nodes_json) as string[]);

    const violations: RuleViolation[] = (
      this.db.prepare('SELECT rule_id, severity, source_path, target_path, message FROM rule_violations WHERE run_id = ?').all(runId) as Record<string, unknown>[]
    ).map((v) => ({
      ruleId: String(v.rule_id),
      severity: v.severity as RuleSeverity,
      sourcePath: String(v.source_path),
      targetPath: v.target_path ? String(v.target_path) : null,
      message: String(v.message),
    }));

    return { run: mapRunRow(runRow), modules, edges, cycles, violations };
  }

  public listRunsForProject(projectName: string): AnalysisRunRecord[] {
    return (
      this.db
        .prepare(
          `SELECT id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
                  total_comment_lines, cycle_count, violation_count, created_at
           FROM analysis_runs WHERE project_name = ? ORDER BY created_at ASC`,
        )
        .all(projectName) as Record<string, unknown>[]
    ).map(mapRunRow);
  }

  public listAllRuns(limit: number = 100): AnalysisRunRecord[] {
    return (
      this.db
        .prepare(
          `SELECT id, project_name, commit_sha, branch_name, total_files, total_logical_loc,
                  total_comment_lines, cycle_count, violation_count, created_at
           FROM analysis_runs ORDER BY created_at DESC LIMIT ?`,
        )
        .all(limit) as Record<string, unknown>[]
    ).map(mapRunRow);
  }
}

function mapRunRow(r: Record<string, unknown>): AnalysisRunRecord {
  return {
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
  };
}

function mapSymbolRow(r: Record<string, unknown>): SymbolDefinition {
  return {
    filePath: String(r.file_path),
    symbolName: String(r.symbol_name),
    symbolKind: r.symbol_kind as SymbolKind,
    parentSymbol: r.parent_symbol ? String(r.parent_symbol) : null,
    isExported: Number(r.is_exported) === 1,
    hasJsdoc: Number(r.has_jsdoc) === 1,
    lineNumber: Number(r.line_number),
    endLineNumber: Number(r.end_line_number),
    paramCount: Number(r.param_count),
    paramNames: [],
    signatureText: String(r.signature_text),
  };
}

function mapHalsteadRow(r: Record<string, unknown>): HalsteadMetrics {
  const effort = Number(r.effort);
  const n1 = Number(r.distinct_operators);
  const n2 = Number(r.distinct_operands);
  return {
    filePath: String(r.file_path),
    distinctOperators: n1,
    distinctOperands: n2,
    totalOperators: Number(r.total_operators),
    totalOperands: Number(r.total_operands),
    vocabulary: Number(r.vocabulary),
    programLength: Number(r.program_length),
    calculatedLength: Number(((n1 > 0 ? n1 * Math.log2(n1) : 0) + (n2 > 0 ? n2 * Math.log2(n2) : 0)).toFixed(2)),
    volume: Number(r.volume),
    difficulty: Number(r.difficulty),
    effort,
    timeSeconds: Number((effort / 18).toFixed(2)),
    estimatedBugs: Number(r.estimated_bugs),
    maintainabilityIndex: Number(r.maintainability_index),
    grade: String(r.grade) as MaintainabilityGrade,
  };
}
