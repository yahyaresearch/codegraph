import { randomUUID } from 'node:crypto';
import { dirname, normalize } from 'node:path';
import { parseSourceModule } from './parser.ts';
import type { SnapshotStorage } from './storage.ts';
import type {
  DependencyEdge,
  LayerBoundaryRule,
  ModuleNodeMetrics,
  RuleViolation,
  SnapshotDiff,
  SnapshotReport,
} from './types.ts';

/**
 * Resolves relative ESM/TS import paths (e.g., `./storage.ts` or `../types`) against
 * the set of known module paths in the analyzed repository.
 */
export function resolveRelativeImport(
  sourceFile: string,
  specifier: string,
  knownFiles: Set<string>,
): string | null {
  if (!specifier.startsWith('.')) {
    return null;
  }
  const sourceDir = dirname(sourceFile).replace(/\\/g, '/');
  const rawJoined = normalize(`${sourceDir}/${specifier}`).replace(/\\/g, '/');

  const candidates = [
    rawJoined,
    `${rawJoined}.ts`,
    `${rawJoined}.tsx`,
    `${rawJoined}.js`,
    `${rawJoined}/index.ts`,
    `${rawJoined}/index.js`,
  ];

  for (const cand of candidates) {
    if (knownFiles.has(cand)) {
      return cand;
    }
  }
  return null;
}

/**
 * Infers an architectural layer tag from file path conventions (e.g., `src/storage.ts` -> `storage`,
 * `src/services/foo.ts` -> `services`, `tests/...` -> `tests`).
 */
export function inferLayerTag(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('/storage') || normalized.endsWith('storage.ts')) {
    return 'storage';
  }
  if (normalized.includes('/types') || normalized.endsWith('types.ts')) {
    return 'types';
  }
  if (normalized.includes('/tests/') || normalized.startsWith('tests/') || normalized.endsWith('.test.ts')) {
    return 'tests';
  }
  if (normalized.includes('/api/') || normalized.includes('/routes/')) {
    return 'api';
  }
  if (normalized.includes('/pipeline/') || normalized.endsWith('parser.ts') || normalized.endsWith('scanner.ts')) {
    return 'pipeline';
  }
  if (normalized.includes('/rules/')) {
    return 'rules';
  }
  if (normalized.includes('/query/')) {
    return 'query';
  }
  if (normalized.includes('/cli/')) {
    return 'cli';
  }
  if (normalized.includes('/web/') || normalized.startsWith('viewer/')) {
    return 'web';
  }
  return 'domain';
}

/**
 * Tarjan's Strongly Connected Components (SCC) algorithm.
 * Returns all nontrivial cycles (size > 1, or self-loops) in deterministic sorted order.
 */
export function detectStronglyConnectedCycles(
  nodes: string[],
  edges: DependencyEdge[],
  includeTypeOnly: boolean = false,
): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const n of nodes) {
    adjacency.set(n, []);
  }
  for (const edge of edges) {
    if (!includeTypeOnly && edge.importKind === 'TYPE_ONLY') {
      continue;
    }
    const list = adjacency.get(edge.sourcePath);
    if (list && !list.includes(edge.targetPath)) {
      list.push(edge.targetPath);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adjacency.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
        if (w === v) {
          break;
        }
      }
      const hasSelfLoop = component.length === 1 && (adjacency.get(v) ?? []).includes(v);
      if (component.length > 1 || hasSelfLoop) {
        cycles.push(component.sort());
      }
    }
  };

  for (const node of [...nodes].sort()) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * Analyzes an in-memory map of source files, computes dependency graphs, complexity,
 * architectural layer violations, persists a historical snapshot, and diffs runs.
 */
export class CodeGraphAnalyzer {
  private readonly storage: SnapshotStorage;

  constructor(storage: SnapshotStorage) {
    this.storage = storage;
  }

  public analyzeAndSave(params: {
    projectName: string;
    commitSha: string;
    branchName: string;
    files: Record<string, string>;
    boundaryRules?: LayerBoundaryRule[];
    maxComplexityPerFile?: number;
    createdAtIso?: string;
  }): SnapshotReport {
    const parsedModules = Object.entries(params.files).map(([path, content]) =>
      parseSourceModule(path, content),
    );
    const knownFiles = new Set(parsedModules.map((m) => m.filePath));
    const layerByFile = new Map<string, string>();
    for (const m of parsedModules) {
      layerByFile.set(m.filePath, inferLayerTag(m.filePath));
    }

    const edges: DependencyEdge[] = [];
    const fanIn = new Map<string, number>();
    const fanOut = new Map<string, number>();
    for (const file of knownFiles) {
      fanIn.set(file, 0);
      fanOut.set(file, 0);
    }

    for (const mod of parsedModules) {
      for (const imp of mod.imports) {
        const resolved = resolveRelativeImport(mod.filePath, imp.specifier, knownFiles);
        if (resolved) {
          edges.push({
            sourcePath: mod.filePath,
            targetPath: resolved,
            importKind: imp.importKind,
          });
          fanOut.set(mod.filePath, (fanOut.get(mod.filePath) ?? 0) + 1);
          fanIn.set(resolved, (fanIn.get(resolved) ?? 0) + 1);
        }
      }
    }

    const cycles = detectStronglyConnectedCycles([...knownFiles], edges, false);
    const violations: RuleViolation[] = [];
    const maxComplexity = params.maxComplexityPerFile ?? 30;

    const modules: ModuleNodeMetrics[] = parsedModules.map((m) => {
      if (m.cyclomaticComplexity > maxComplexity) {
        violations.push({
          ruleId: 'COMPLEXITY_THRESHOLD',
          severity: 'WARN',
          sourcePath: m.filePath,
          targetPath: null,
          message: `Cyclomatic complexity ${m.cyclomaticComplexity} exceeds threshold ${maxComplexity}`,
        });
      }

      return {
        filePath: m.filePath,
        layerTag: layerByFile.get(m.filePath) ?? 'domain',
        logicalLoc: m.logicalLoc,
        commentLines: m.commentLines,
        cyclomaticComplexity: m.cyclomaticComplexity,
        fanIn: fanIn.get(m.filePath) ?? 0,
        fanOut: fanOut.get(m.filePath) ?? 0,
        contentSha256: m.contentSha256,
      };
    });

    const rules = params.boundaryRules ?? [];
    for (const edge of edges) {
      const fromLayer = layerByFile.get(edge.sourcePath) ?? 'domain';
      const toLayer = layerByFile.get(edge.targetPath) ?? 'domain';
      for (const rule of rules) {
        if (rule.fromLayer === fromLayer && rule.forbiddenTargetLayer === toLayer) {
          violations.push({
            ruleId: rule.ruleId,
            severity: rule.severity,
            sourcePath: edge.sourcePath,
            targetPath: edge.targetPath,
            message: `${rule.rationale} (${fromLayer} -> ${toLayer})`,
          });
        }
      }
    }

    for (const cycle of cycles) {
      violations.push({
        ruleId: 'NO_CIRCULAR_DEPENDENCY',
        severity: 'ERROR',
        sourcePath: cycle[0],
        targetPath: cycle[cycle.length - 1],
        message: `Circular dependency detected: ${cycle.join(' -> ')}`,
      });
    }

    const totalLogicalLoc = modules.reduce((s, m) => s + m.logicalLoc, 0);
    const totalCommentLines = modules.reduce((s, m) => s + m.commentLines, 0);

    const report: SnapshotReport = {
      run: {
        id: randomUUID(),
        projectName: params.projectName,
        commitSha: params.commitSha,
        branchName: params.branchName,
        totalFiles: modules.length,
        totalLogicalLoc,
        totalCommentLines,
        cycleCount: cycles.length,
        violationCount: violations.length,
        createdAt: params.createdAtIso ?? new Date().toISOString(),
      },
      modules,
      edges,
      cycles,
      violations,
    };

    this.storage.saveSnapshot(report);
    return report;
  }

  /**
   * Compares two persisted analysis snapshots to report LOC growth, complexity drift,
   * newly introduced cycles, and resolved cycles between commits.
   */
  public diffSnapshots(baseRunId: string, headRunId: string): SnapshotDiff {
    const base = this.storage.loadSnapshot(baseRunId);
    const head = this.storage.loadSnapshot(headRunId);
    if (!base || !head) {
      throw new Error(`Missing snapshot(s) for diff: base=${baseRunId}, head=${headRunId}`);
    }

    const baseFiles = new Set(base.modules.map((m) => m.filePath));
    const headFiles = new Set(head.modules.map((m) => m.filePath));

    const addedModules = [...headFiles].filter((f) => !baseFiles.has(f)).sort();
    const removedModules = [...baseFiles].filter((f) => !headFiles.has(f)).sort();

    const baseComplexity = base.modules.reduce((s, m) => s + m.cyclomaticComplexity, 0);
    const headComplexity = head.modules.reduce((s, m) => s + m.cyclomaticComplexity, 0);

    const cycleKey = (c: string[]) => c.join('|');
    const baseCycleKeys = new Set(base.cycles.map(cycleKey));
    const headCycleKeys = new Set(head.cycles.map(cycleKey));

    const newCycles = head.cycles.filter((c) => !baseCycleKeys.has(cycleKey(c)));
    const resolvedCycles = base.cycles.filter((c) => !headCycleKeys.has(cycleKey(c)));

    return {
      baseRunId,
      headRunId,
      locDelta: head.run.totalLogicalLoc - base.run.totalLogicalLoc,
      complexityDelta: headComplexity - baseComplexity,
      newCycles,
      resolvedCycles,
      newViolationsCount: Math.max(0, head.run.violationCount - base.run.violationCount),
      addedModules,
      removedModules,
    };
  }
}

