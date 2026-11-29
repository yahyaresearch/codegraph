import { randomUUID } from 'node:crypto';
import { detectStronglyConnectedCycles, inferLayerTag, resolveRelativeImport } from '../graph.ts';
import { parseSourceModule } from '../parser.ts';
import { detectDuplicateCodeBlocks } from '../query/duplicate_detector.ts';
import { computeTopologicalBuildOrder } from '../query/impact_analyzer.ts';
import { RuleRegistry } from '../rules/rule_registry.ts';
import { buildSarifReport } from '../rules/sarif_exporter.ts';
import type { SnapshotStorage } from '../storage.ts';
import type {
  CallReference,
  DependencyEdge,
  EnhancedRuleViolation,
  HalsteadMetrics,
  LayerBoundaryRule,
  ModuleNodeMetrics,
  PipelineExecutionReport,
  PipelineStageSummary,
  RuleEngineThresholds,
  RuleViolation,
  SnapshotReport,
  SymbolDefinition,
} from '../types.ts';
import { computeAverageMaintainability, computeHalsteadMetrics } from './halstead_metrics.ts';
import { extractModuleSymbolsAndCalls, resolveCrossFileCallTargets } from './symbol_extractor.ts';

export interface PipelineRunOptions {
  projectName: string;
  commitSha: string;
  branchName: string;
  files: Record<string, string>;
  boundaryRules?: LayerBoundaryRule[];
  thresholds?: Partial<RuleEngineThresholds>;
  createdAtIso?: string;
  persist?: boolean;
  includeInfoInSarif?: boolean;
}

/**
 * Multi-stage compiler & static observatory pipeline:
 * 1. Lexical/structural parsing -> 2. Symbol & call extraction ->
 * 3. Dependency graph, Tarjan SCC & Kahn topological ordering ->
 * 4. Halstead/MI & duplicate shingle detection ->
 * 5. Pluggable rule evaluation & SARIF v2.1.0 synthesis -> 6. SQLite persistence.
 */
export class MultiStageCompilerPipeline {
  private readonly storage: SnapshotStorage | null;
  private readonly registry: RuleRegistry;

  constructor(storage: SnapshotStorage | null = null, registry?: RuleRegistry) {
    this.storage = storage;
    this.registry = registry ?? new RuleRegistry();
  }

  public getRuleRegistry(): RuleRegistry {
    return this.registry;
  }

  public execute(options: PipelineRunOptions): PipelineExecutionReport {
    const stages: PipelineStageSummary[] = [];
    if (options.thresholds) this.registry.updateThresholds(options.thresholds);
    if (this.storage) {
      for (const custom of this.storage.listCustomRules()) this.registry.applyCustomRuleRecord(custom);
    }

    const t1 = performance.now();
    const parsedModules = Object.entries(options.files)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([filePath, content]) => parseSourceModule(filePath, content));
    const knownFiles = new Set(parsedModules.map((m) => m.filePath));
    stages.push({ stage: '1.parse_modules', durationMs: Number((performance.now() - t1).toFixed(2)), itemsProcessed: parsedModules.length, detail: `Parsed ${parsedModules.length} modules` });

    const t2 = performance.now();
    const symbols: SymbolDefinition[] = [];
    const rawCalls: CallReference[] = [];
    for (const [rawPath, content] of Object.entries(options.files)) {
      const extracted = extractModuleSymbolsAndCalls(rawPath, content);
      symbols.push(...extracted.symbols);
      rawCalls.push(...extracted.calls);
    }
    const callReferences = resolveCrossFileCallTargets(rawCalls, symbols);
    stages.push({ stage: '2.extract_symbols', durationMs: Number((performance.now() - t2).toFixed(2)), itemsProcessed: symbols.length + callReferences.length, detail: `${symbols.length} symbols, ${callReferences.length} calls` });

    const t3 = performance.now();
    const layerByFile = new Map<string, string>();
    const fanIn = new Map<string, number>();
    const fanOut = new Map<string, number>();
    for (const m of parsedModules) {
      layerByFile.set(m.filePath, inferLayerTag(m.filePath));
      fanIn.set(m.filePath, 0);
      fanOut.set(m.filePath, 0);
    }

    const edges: DependencyEdge[] = [];
    for (const mod of parsedModules) {
      for (const imp of mod.imports) {
        const resolved = resolveRelativeImport(mod.filePath, imp.specifier, knownFiles);
        if (resolved) {
          edges.push({ sourcePath: mod.filePath, targetPath: resolved, importKind: imp.importKind });
          fanOut.set(mod.filePath, (fanOut.get(mod.filePath) ?? 0) + 1);
          fanIn.set(resolved, (fanIn.get(resolved) ?? 0) + 1);
        }
      }
    }

    const modules: ModuleNodeMetrics[] = parsedModules.map((m) => ({
      filePath: m.filePath,
      layerTag: layerByFile.get(m.filePath) ?? 'domain',
      logicalLoc: m.logicalLoc,
      commentLines: m.commentLines,
      cyclomaticComplexity: m.cyclomaticComplexity,
      fanIn: fanIn.get(m.filePath) ?? 0,
      fanOut: fanOut.get(m.filePath) ?? 0,
      contentSha256: m.contentSha256,
    }));

    const cycles = detectStronglyConnectedCycles([...knownFiles], edges, false);
    const buildOrder = computeTopologicalBuildOrder(modules, edges, false);
    stages.push({ stage: '3.graph_and_scc', durationMs: Number((performance.now() - t3).toFixed(2)), itemsProcessed: edges.length, detail: `${edges.length} edges, ${cycles.length} cycles, ${buildOrder.buildWaves.length} waves` });

    const t4 = performance.now();
    const halsteadByFile: HalsteadMetrics[] = parsedModules.map((mod) => {
      const rawContent = options.files[mod.filePath] ?? options.files[mod.filePath.replace(/\//g, '\\')] ?? '';
      return computeHalsteadMetrics(mod.filePath, rawContent, mod.cyclomaticComplexity, mod.logicalLoc);
    });
    const averageMaintainabilityIndex = computeAverageMaintainability(halsteadByFile);
    const duplicates = detectDuplicateCodeBlocks(options.files);
    stages.push({ stage: '4.halstead_and_duplicates', durationMs: Number((performance.now() - t4).toFixed(2)), itemsProcessed: halsteadByFile.length, detail: `Avg MI=${averageMaintainabilityIndex}, dup=${duplicates.duplicationPct}%` });

    const t5 = performance.now();
    const enhancedViolations: EnhancedRuleViolation[] = this.registry.evaluateAll({
      modules, edges, cycles, symbols, halsteadByFile,
      boundaryRules: options.boundaryRules ?? [], files: options.files,
    });
    const coreViolations: RuleViolation[] = enhancedViolations
      .filter((v) => v.severity === 'ERROR' || v.severity === 'WARN')
      .map((v) => ({ ruleId: v.ruleId, severity: v.severity === 'ERROR' ? 'ERROR' : 'WARN', sourcePath: v.sourcePath, targetPath: v.targetPath, message: v.message }));

    const snapshot: SnapshotReport = {
      run: {
        id: randomUUID(),
        projectName: options.projectName,
        commitSha: options.commitSha,
        branchName: options.branchName,
        totalFiles: modules.length,
        totalLogicalLoc: modules.reduce((s, m) => s + m.logicalLoc, 0),
        totalCommentLines: modules.reduce((s, m) => s + m.commentLines, 0),
        cycleCount: cycles.length,
        violationCount: coreViolations.length,
        createdAt: options.createdAtIso ?? new Date().toISOString(),
      },
      modules,
      edges,
      cycles,
      violations: coreViolations,
    };

    const sarif = buildSarifReport(snapshot, enhancedViolations, {
      includeInfo: options.includeInfoInSarif ?? true,
      averageMaintainabilityIndex,
    });
    stages.push({ stage: '5.rules_and_sarif', durationMs: Number((performance.now() - t5).toFixed(2)), itemsProcessed: enhancedViolations.length, detail: `${coreViolations.length} WARN/ERROR findings` });

    if ((options.persist ?? Boolean(this.storage)) && this.storage) {
      const t6 = performance.now();
      this.storage.saveSnapshot(snapshot);
      this.storage.saveExtendedArtifacts({ runId: snapshot.run.id, symbols, callReferences, halsteadByFile, sarif });
      stages.push({ stage: '6.sqlite_persist', durationMs: Number((performance.now() - t6).toFixed(2)), itemsProcessed: 1, detail: `Persisted ${snapshot.run.id}` });
    }

    return {
      snapshot, symbols, callReferences, halsteadByFile, averageMaintainabilityIndex,
      enhancedViolations, buildOrder, duplicates, sarif, stages,
    };
  }
}
