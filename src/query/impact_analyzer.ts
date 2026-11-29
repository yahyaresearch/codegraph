import type {
  DependencyEdge,
  ImpactAnalysisResult,
  ImpactNode,
  ImportKind,
  ModuleNodeMetrics,
  TopologicalBuildOrderResult,
} from '../types.ts';

function normalizeSeedMatches(seedFiles: string[], knownFiles: string[]): {
  matched: string[];
  unmatched: string[];
} {
  const knownSet = new Set(knownFiles);
  const matched: string[] = [];
  const unmatched: string[] = [];

  for (const rawSeed of seedFiles) {
    const normalized = rawSeed.replace(/\\/g, '/').replace(/^\.\//, '');
    if (knownSet.has(normalized)) {
      if (!matched.includes(normalized)) {
        matched.push(normalized);
      }
      continue;
    }

    const suffixMatches = knownFiles.filter(
      (f) => f.endsWith(`/${normalized}`) || f === normalized,
    );
    if (suffixMatches.length > 0) {
      for (const m of suffixMatches.sort()) {
        if (!matched.includes(m)) {
          matched.push(m);
        }
      }
    } else {
      unmatched.push(rawSeed);
    }
  }

  return { matched, unmatched };
}

/**
 * Reverse-BFS transitive blast-radius calculator.
 * Given changed file(s), computes direct (depth=1) and transitive (depth>=2) impacted
 * callers, affected test suites, shortest propagation chains, and severity score.
 */
export function computeBlastRadius(params: {
  modules: ModuleNodeMetrics[];
  edges: DependencyEdge[];
  changedFiles: string[];
  includeTypeOnly?: boolean;
}): ImpactAnalysisResult {
  const includeTypeOnly = params.includeTypeOnly ?? false;
  const knownFiles = params.modules.map((m) => m.filePath);
  const moduleByPath = new Map(params.modules.map((m) => [m.filePath, m]));

  const { matched, unmatched } = normalizeSeedMatches(params.changedFiles, knownFiles);

  // Reverse adjacency: targetPath -> incoming edges from dependent modules
  const reverseAdj = new Map<string, Array<{ caller: string; importKind: ImportKind }>>();
  for (const file of knownFiles) {
    reverseAdj.set(file, []);
  }
  for (const edge of params.edges) {
    if (!includeTypeOnly && edge.importKind === 'TYPE_ONLY') {
      continue;
    }
    const list = reverseAdj.get(edge.targetPath);
    if (list && !list.some((item) => item.caller === edge.sourcePath && item.importKind === edge.importKind)) {
      list.push({ caller: edge.sourcePath, importKind: edge.importKind });
    }
  }

  const visited = new Set<string>(matched);
  const queue: Array<{ filePath: string; depth: number; path: string[]; viaEdgeKind: ImportKind }> = [];

  for (const seed of matched) {
    for (const rev of reverseAdj.get(seed) ?? []) {
      if (!visited.has(rev.caller)) {
        visited.add(rev.caller);
        queue.push({
          filePath: rev.caller,
          depth: 1,
          path: [seed, rev.caller],
          viaEdgeKind: rev.importKind,
        });
      }
    }
  }

  const impactedNodes: ImpactNode[] = [];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;

    const mod = moduleByPath.get(current.filePath);
    const layerTag = mod?.layerTag ?? 'domain';
    const isTestFile =
      layerTag === 'tests' ||
      current.filePath.includes('/tests/') ||
      current.filePath.endsWith('.test.ts') ||
      current.filePath.endsWith('.test.js');

    impactedNodes.push({
      filePath: current.filePath,
      depth: current.depth,
      layerTag,
      viaEdgeKind: current.viaEdgeKind,
      shortestPath: current.path,
      isTestFile,
    });

    for (const rev of reverseAdj.get(current.filePath) ?? []) {
      if (!visited.has(rev.caller)) {
        visited.add(rev.caller);
        queue.push({
          filePath: rev.caller,
          depth: current.depth + 1,
          path: [...current.path, rev.caller],
          viaEdgeKind: rev.importKind,
        });
      }
    }
  }

  impactedNodes.sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.filePath.localeCompare(b.filePath);
  });

  const directImpacted = impactedNodes.filter((n) => n.depth === 1);
  const transitiveImpacted = impactedNodes.filter((n) => n.depth > 1);
  const allImpactedFiles = impactedNodes.map((n) => n.filePath);
  const impactedTests = impactedNodes.filter((n) => n.isTestFile).map((n) => n.filePath);

  const impactRatioPct =
    knownFiles.length > 0
      ? Number(((impactedNodes.length / knownFiles.length) * 100).toFixed(2))
      : 0;

  let blastRadiusScore = 0;
  for (const node of impactedNodes) {
    const mod = moduleByPath.get(node.filePath);
    const weight = (1 + (mod?.fanIn ?? 0) * 0.5) / node.depth;
    blastRadiusScore += weight;
  }

  return {
    seedFiles: matched,
    unmatchedSeeds: unmatched,
    includeTypeOnly,
    directImpacted,
    transitiveImpacted,
    allImpactedFiles,
    impactedTests,
    impactRatioPct,
    blastRadiusScore: Number(blastRadiusScore.toFixed(2)),
  };
}

/**
 * Computes deterministic build order and parallel build waves via Kahn's topological sort.
 * If module `A` imports `B`, `B` must be built before `A` (directed build edge `B -> A`).
 */
export function computeTopologicalBuildOrder(
  modules: ModuleNodeMetrics[],
  edges: DependencyEdge[],
  includeTypeOnly: boolean = false,
): TopologicalBuildOrderResult {
  const nodes = modules.map((m) => m.filePath).sort();
  const nodeSet = new Set(nodes);

  // Build adjacency: dependency -> dependent
  const dependents = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const n of nodes) {
    dependents.set(n, new Set());
    inDegree.set(n, 0);
  }

  let unresolvedDependencies = 0;
  for (const edge of edges) {
    if (!includeTypeOnly && edge.importKind === 'TYPE_ONLY') {
      continue;
    }
    if (!nodeSet.has(edge.sourcePath) || !nodeSet.has(edge.targetPath)) {
      unresolvedDependencies += 1;
      continue;
    }
    if (edge.sourcePath === edge.targetPath) {
      continue;
    }
    const depSet = dependents.get(edge.targetPath)!;
    if (!depSet.has(edge.sourcePath)) {
      depSet.add(edge.sourcePath);
      inDegree.set(edge.sourcePath, (inDegree.get(edge.sourcePath) ?? 0) + 1);
    }
  }

  let frontier = nodes.filter((n) => (inDegree.get(n) ?? 0) === 0).sort();
  const buildOrder: string[] = [];
  const buildWaves: string[][] = [];

  while (frontier.length > 0) {
    buildWaves.push([...frontier]);
    const nextFrontier: string[] = [];

    for (const u of frontier) {
      buildOrder.push(u);
      for (const v of dependents.get(u) ?? []) {
        const updated = (inDegree.get(v) ?? 0) - 1;
        inDegree.set(v, updated);
        if (updated === 0) {
          nextFrontier.push(v);
        }
      }
    }

    frontier = nextFrontier.sort();
  }

  const resolvedSet = new Set(buildOrder);
  const cyclicNodes = nodes.filter((n) => !resolvedSet.has(n));

  return {
    buildOrder,
    buildWaves,
    hasCycle: cyclicNodes.length > 0,
    cyclicNodes,
    unresolvedDependencies,
  };
}
