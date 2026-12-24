import type { DatabaseSync } from 'node:sqlite';
import type { JobContext } from '../jobs/job_runner.ts';
import type { SecretFinding } from '../scan/secret_scanner.ts';
import type { RiskFinding } from '../scan/risk_scanner.ts';
import { buildActionPlan } from './action_planner.ts';
import { analyzeFileComplexity } from './complexity.ts';
import { detectConservativeDeadCode } from './dead_code.ts';
import { analyzeDependencyManifests } from './dependency_manifests.ts';
import { findDuplicateBlocks } from './duplicates.ts';
import { buildDependencyGraph } from './graph_builder.ts';
import { scoreFileHealth, scoreProjectHealth } from './health_scoring.ts';
import { collectGitChurnCounts, computeHotspots } from './hotspots.ts';
import { extractAllImports } from './import_resolvers.ts';

export interface RunAnalysisPipelineParams {
  db: DatabaseSync;
  scanId: string;
  targetDir: string;
  files: Record<string, string>;
  languagesByPath: Record<string, string>;
  fileKindsByPath: Record<string, string>;
  commentDensityByPath: Record<string, number>;
  secrets: SecretFinding[];
  risks: RiskFinding[];
  commentedOutCount: number;
  todoCount: number;
  testToSourceRatio: number;
  commentDensityPct: number;
  ctx: JobContext;
}

export function runAnalysisPipeline(params: RunAnalysisPipelineParams): {
  projectScore: number;
  projectGrade: string;
  cycleCount: number;
  deadCodeCount: number;
  duplicationPct: number;
  actionCount: number;
} {
  const { db, scanId, files, languagesByPath, fileKindsByPath, ctx } = params;
  const paths = Object.keys(files);

  ctx.updateProgress({ stage: 'analyzing', percent: 95, message: 'Mapping imports and dependencies...' });
  const { edges } = extractAllImports(files, languagesByPath);

  const locByPath: Record<string, number> = {};
  const complexityByPath = new Map<string, number>();
  const complexityResults = new Map<string, ReturnType<typeof analyzeFileComplexity>>();

  for (const p of paths) {
    const res = analyzeFileComplexity(p, files[p], languagesByPath[p] ?? 'other');
    locByPath[p] = res.loc;
    complexityByPath.set(p, res.cyclomatic);
    complexityResults.set(p, res);
  }

  const graph = buildDependencyGraph({ filePaths: paths, languagesByPath, locByPath, edges });
  const deadCode = detectConservativeDeadCode({ modules: graph.modules, files, languagesByPath });
  const duplicates = findDuplicateBlocks({ files, fileKindsByPath, windowLines: 6, skipTests: true });
  const manifests = analyzeDependencyManifests(files);
  const churnMap = collectGitChurnCounts(params.targetDir, 150);

  const hotspots = computeHotspots(
    graph.modules.map((m) => ({ path: m.path, loc: m.loc, complexity: complexityByPath.get(m.path) ?? 1, isTest: m.isTest })),
    churnMap,
  );
  const hotspotByPath = new Map(hotspots.map((h) => [h.path, h]));

  const secretCountByFile = new Map<string, number>();
  for (const s of params.secrets) secretCountByFile.set(s.filePath, (secretCountByFile.get(s.filePath) ?? 0) + 1);

  const riskHighByFile = new Map<string, number>();
  const riskLowByFile = new Map<string, number>();
  for (const r of params.risks) {
    if (r.severity === 'critical' || r.severity === 'high') riskHighByFile.set(r.filePath, (riskHighByFile.get(r.filePath) ?? 0) + 1);
    else riskLowByFile.set(r.filePath, (riskLowByFile.get(r.filePath) ?? 0) + 1);
  }

  const deadByFile = new Map<string, number>();
  for (const d of deadCode) deadByFile.set(d.path, (deadByFile.get(d.path) ?? 0) + 1);

  const avgComplexity = graph.modules.length > 0
    ? Number((graph.modules.reduce((s, m) => s + (complexityByPath.get(m.path) ?? 1), 0) / graph.modules.length).toFixed(1))
    : 0;
  const avgFanOut = graph.modules.length > 0
    ? Number((graph.modules.reduce((s, m) => s + m.fanOut, 0) / graph.modules.length).toFixed(1))
    : 0;
  const highRiskCount = params.risks.filter((r) => r.severity === 'critical' || r.severity === 'high').length;
  const largeFileCount = graph.modules.filter((m) => !m.isTest && m.loc >= 500).length;

  const projectHealth = scoreProjectHealth({
    totalFiles: graph.modules.length,
    avgComplexity,
    duplicationPct: duplicates.duplicationPct,
    deadCodeCount: deadCode.length,
    cycleCount: graph.cycles.length,
    avgFanOut,
    commentDensityPct: params.commentDensityPct,
    openSecretCount: params.secrets.length,
    highRiskCount,
    testToSourceRatio: params.testToSourceRatio,
    largeFileCount,
  });

  const dupGroupMap = new Map<string, { paths: Set<string>; lineCount: number }>();
  for (const occ of duplicates.occurrences) {
    const g = dupGroupMap.get(occ.groupId) ?? { paths: new Set<string>(), lineCount: occ.lineEnd - occ.lineStart + 1 };
    g.paths.add(occ.path);
    dupGroupMap.set(occ.groupId, g);
  }

  const actions = buildActionPlan({
    secrets: params.secrets,
    cycles: graph.cycles,
    modules: graph.modules,
    complexityByPath,
    deadCode,
    risks: params.risks,
    dependencies: manifests.dependencies,
    duplicateGroups: [...dupGroupMap.entries()].map(([groupId, g]) => ({ groupId, paths: [...g.paths], lineCount: g.lineCount })),
    commentedOutCount: params.commentedOutCount,
    todoCount: params.todoCount,
  });

  ctx.updateProgress({ stage: 'grading', percent: 98, message: 'Saving graph, health grades, and action plan...' });

  db.exec('BEGIN IMMEDIATE;');
  try {
    const insMod = db.prepare(
      `INSERT OR REPLACE INTO scan_modules (
         scan_id, path, language, loc, complexity, cognitive_complexity, max_nesting, function_count,
         maintainability, halstead_volume, fan_in, fan_out, instability, layer_depth,
         in_cycle, is_entry, is_test, hotspot_score, churn_commits
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insHealth = db.prepare(
      `INSERT INTO scan_health (scan_id, scope, path, score, grade, factors_json) VALUES (?, ?, ?, ?, ?, ?)`,
    );

    insHealth.run(scanId, 'project', '', projectHealth.score, projectHealth.grade, JSON.stringify(projectHealth.factors));

    for (const m of graph.modules) {
      const cx = complexityResults.get(m.path);
      const hs = hotspotByPath.get(m.path);
      insMod.run(
        scanId, m.path, m.language, m.loc, cx?.cyclomatic ?? 1, cx?.cognitive ?? 0, cx?.maxNesting ?? 0,
        cx?.functions.length ?? 0, cx?.maintainabilityIndex ?? 100, cx?.halsteadVolume ?? 0,
        m.fanIn, m.fanOut, m.instability, m.layerDepth, m.inCycle ? 1 : 0, m.isEntry ? 1 : 0,
        m.isTest ? 1 : 0, hs?.hotspotScore ?? 0, hs?.churnCommits ?? 0,
      );

      const longFns = (cx?.functions ?? []).filter((f) => f.lengthLines > 60).length;
      const fh = scoreFileHealth({
        loc: m.loc,
        complexity: cx?.cyclomatic ?? 1,
        longFunctions: longFns,
        totalFunctions: cx?.functions.length ?? 0,
        fanOut: m.fanOut,
        inCycle: m.inCycle,
        secretCount: secretCountByFile.get(m.path) ?? 0,
        riskHighCount: riskHighByFile.get(m.path) ?? 0,
        riskLowCount: riskLowByFile.get(m.path) ?? 0,
        commentDensityPct: params.commentDensityByPath[m.path] ?? 0,
        deadCount: deadByFile.get(m.path) ?? 0,
      });
      insHealth.run(scanId, 'file', m.path, fh.score, fh.grade, JSON.stringify(fh.factors));
    }

    const insEdge = db.prepare(
      `INSERT INTO scan_edges (scan_id, from_path, to_path, kind, resolved, weight) VALUES (?, ?, ?, ?, ?, 1)`,
    );
    for (const e of graph.edges) {
      insEdge.run(scanId, e.fromPath, e.toPath, e.kind, e.resolved ? 1 : 0);
    }

    const insCycle = db.prepare(
      `INSERT INTO scan_cycles (scan_id, cycle_id, size, paths_json, suggested_break_json, severity) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const c of graph.cycles) {
      insCycle.run(scanId, c.cycleId, c.size, JSON.stringify(c.paths), JSON.stringify(c.suggestedBreak), c.severity);
    }

    const insDead = db.prepare(
      `INSERT INTO scan_dead_code (scan_id, path, symbol, kind, line, confidence, reason) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const d of deadCode) {
      insDead.run(scanId, d.path, d.symbol, d.kind, d.line, d.confidence, d.reason);
    }

    const insDup = db.prepare(
      `INSERT INTO scan_duplicates (scan_id, group_id, path, line_start, line_end, token_count, similarity) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const o of duplicates.occurrences) {
      insDup.run(scanId, o.groupId, o.path, o.lineStart, o.lineEnd, o.tokenCount, o.similarity);
    }

    const insDep = db.prepare(
      `INSERT INTO scan_dependencies (scan_id, manifest, ecosystem, name, version_spec, dev, pinned, pin_kind, license_hint, flags_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const dep of manifests.dependencies) {
      insDep.run(scanId, dep.manifest, dep.ecosystem, dep.name, dep.versionSpec, dep.dev ? 1 : 0, dep.pinned ? 1 : 0, dep.pinKind, dep.licenseHint, JSON.stringify(dep.flags));
    }

    const insAction = db.prepare(
      `INSERT INTO scan_actions (scan_id, rank, kind, bucket, title, reason, effort, impact, score, targets_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
    );
    for (const a of actions) {
      insAction.run(scanId, a.rank, a.kind, a.bucket, a.title, a.reason, a.effort, a.impact, a.score, JSON.stringify(a.targets));
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    projectScore: projectHealth.score,
    projectGrade: projectHealth.grade,
    cycleCount: graph.cycles.length,
    deadCodeCount: deadCode.length,
    duplicationPct: duplicates.duplicationPct,
    actionCount: actions.length,
  };
}

