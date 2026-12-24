import { detectStronglyConnectedCycles } from '../graph.ts';
import type { DependencyEdge, ImportKind } from '../types.ts';
import type { ExtractedImportEdge } from './import_resolvers.ts';

export interface GraphModuleMetrics {
  path: string;
  language: string;
  loc: number;
  fanIn: number;
  fanOut: number;
  instability: number;
  layerDepth: number;
  inCycle: boolean;
  isEntry: boolean;
  isTest: boolean;
}

export interface CycleDetail {
  cycleId: string;
  size: number;
  paths: string[];
  severity: 'critical' | 'high' | 'medium' | 'low';
  suggestedBreak: { fromPath: string; toPath: string; reason: string };
}

export interface GraphBuildStats {
  nodeCount: number;
  edgeCount: number;
  density: number;
  componentCount: number;
  cycleCount: number;
  orphanCount: number;
  entryCount: number;
  longestChainDepth: number;
}

export interface BuiltGraphResult {
  modules: GraphModuleMetrics[];
  edges: ExtractedImportEdge[];
  cycles: CycleDetail[];
  stats: GraphBuildStats;
}

const ENTRY_NAME_RE = /(^|\/)(index|main|app|server|cli|entry|manage|program|__main__)\.(ts|tsx|js|jsx|mjs|py|go|rs|java|cs|php|rb)$/i;
const TEST_RE = /(^|\/)(test|tests|__tests__|spec|specs|e2e)\/|(\.test\.|\.spec\.|_test\.)/i;

function mapEdgeKindToLegacy(kind: ExtractedImportEdge['kind']): ImportKind {
  if (kind === 'type_only') return 'TYPE_ONLY';
  if (kind === 'dynamic') return 'DYNAMIC';
  return 'STATIC';
}

function countConnectedComponents(nodes: string[], edges: ExtractedImportEdge[]): number {
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n, new Set());
  for (const e of edges) {
    adj.get(e.fromPath)?.add(e.toPath);
    adj.get(e.toPath)?.add(e.fromPath);
  }
  const visited = new Set<string>();
  let count = 0;
  for (const start of nodes) {
    if (visited.has(start)) continue;
    count += 1;
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
  }
  return count;
}

function computeLongestChain(nodes: string[], edges: ExtractedImportEdge[]): number {
  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) { adj.set(n, []); inDeg.set(n, 0); }
  for (const e of edges) {
    if (e.kind === 'type_only') continue;
    adj.get(e.fromPath)?.push(e.toPath);
    inDeg.set(e.toPath, (inDeg.get(e.toPath) ?? 0) + 1);
  }
  const dist = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDeg.get(n) ?? 0) === 0) {
      queue.push(n);
      dist.set(n, 1);
    }
  }
  let maxDepth = 0;
  let seen = 0;
  while (queue.length > 0 && seen <= nodes.length) {
    const u = queue.shift()!;
    seen += 1;
    const d = dist.get(u) ?? 1;
    if (d > maxDepth) maxDepth = d;
    for (const v of adj.get(u) ?? []) {
      if (d + 1 > (dist.get(v) ?? 0)) dist.set(v, d + 1);
      const nextDeg = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }
  return maxDepth;
}

function suggestCycleBreak(paths: string[], edges: ExtractedImportEdge[], fanInMap: Map<string, number>): CycleDetail['suggestedBreak'] {
  const memberSet = new Set(paths);
  let best: { fromPath: string; toPath: string; score: number } | null = null;
  for (const e of edges) {
    if (!memberSet.has(e.fromPath) || !memberSet.has(e.toPath)) continue;
    const score = (e.kind === 'type_only' ? 10 : 0) + (fanInMap.get(e.toPath) ?? 0);
    if (!best || score < best.score) {
      best = { fromPath: e.fromPath, toPath: e.toPath, score };
    }
  }
  if (!best) {
    return {
      fromPath: paths[0] ?? '',
      toPath: paths[1] ?? paths[0] ?? '',
      reason: 'Extract shared types or helpers into a separate lower-level module.',
    };
  }
  return {
    fromPath: best.fromPath,
    toPath: best.toPath,
    reason: `Moving the dependency from "${best.fromPath}" to "${best.toPath}" into a shared module breaks the cycle with minimal ripple.`,
  };
}

export function buildDependencyGraph(params: {
  filePaths: string[];
  languagesByPath: Record<string, string>;
  locByPath: Record<string, number>;
  edges: ExtractedImportEdge[];
}): BuiltGraphResult {
  const nodes = [...new Set(params.filePaths)].sort();
  const nodeSet = new Set(nodes);
  const filteredEdges = params.edges.filter((e) => nodeSet.has(e.fromPath) && nodeSet.has(e.toPath));

  const legacyEdges: DependencyEdge[] = filteredEdges.map((e) => ({
    sourcePath: e.fromPath,
    targetPath: e.toPath,
    importKind: mapEdgeKindToLegacy(e.kind),
  }));

  // Reuse the tested Tarjan SCC detector from src/graph.ts directly.
  const rawCycles = detectStronglyConnectedCycles(nodes, legacyEdges, false);
  const cycleMemberSet = new Set<string>();
  for (const c of rawCycles) {
    for (const p of c) cycleMemberSet.add(p);
  }

  const fanIn = new Map<string, number>();
  const fanOut = new Map<string, number>();
  for (const n of nodes) { fanIn.set(n, 0); fanOut.set(n, 0); }
  for (const e of filteredEdges) {
    if (e.kind === 'type_only') continue;
    fanOut.set(e.fromPath, (fanOut.get(e.fromPath) ?? 0) + 1);
    fanIn.set(e.toPath, (fanIn.get(e.toPath) ?? 0) + 1);
  }

  const modules: GraphModuleMetrics[] = nodes.map((p) => {
    const fi = fanIn.get(p) ?? 0;
    const fo = fanOut.get(p) ?? 0;
    const instability = fi + fo > 0 ? Number((fo / (fi + fo)).toFixed(2)) : 0;
    const isTest = TEST_RE.test(p);
    const isEntry = !isTest && (ENTRY_NAME_RE.test(p) || (fi === 0 && fo > 0));
    const layerDepth = Math.max(0, p.split('/').length - 1);
    return {
      path: p,
      language: params.languagesByPath[p] ?? 'other',
      loc: params.locByPath[p] ?? 0,
      fanIn: fi,
      fanOut: fo,
      instability,
      layerDepth,
      inCycle: cycleMemberSet.has(p),
      isEntry,
      isTest,
    };
  });

  const cycles: CycleDetail[] = rawCycles.map((paths, idx) => {
    const size = paths.length;
    const severity: CycleDetail['severity'] = size >= 6 ? 'critical' : size >= 4 ? 'high' : size === 3 ? 'medium' : 'low';
    return {
      cycleId: `cyc-${idx + 1}`,
      size,
      paths,
      severity,
      suggestedBreak: suggestCycleBreak(paths, filteredEdges, fanIn),
    };
  });

  const orphanCount = modules.filter((m) => m.fanIn === 0 && m.fanOut === 0 && !m.isTest && !m.isEntry).length;
  const entryCount = modules.filter((m) => m.isEntry).length;
  const maxPossibleEdges = nodes.length > 1 ? nodes.length * (nodes.length - 1) : 1;
  const density = Number(((filteredEdges.length / maxPossibleEdges) * 100).toFixed(3));

  return {
    modules,
    edges: filteredEdges,
    cycles,
    stats: {
      nodeCount: nodes.length,
      edgeCount: filteredEdges.length,
      density,
      componentCount: countConnectedComponents(nodes, filteredEdges),
      cycleCount: cycles.length,
      orphanCount,
      entryCount,
      longestChainDepth: computeLongestChain(nodes, filteredEdges),
    },
  };
}

