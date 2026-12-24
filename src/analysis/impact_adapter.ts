import type { DatabaseSync } from 'node:sqlite';
import { computeBlastRadius } from '../query/impact_analyzer.ts';
import type { DependencyEdge, ImportKind, ModuleNodeMetrics } from '../types.ts';

function mapEdgeKind(kind: string): ImportKind {
  if (kind === 'type_only') return 'TYPE_ONLY';
  if (kind === 'dynamic') return 'DYNAMIC';
  return 'STATIC';
}

export function computeScanFileBlastRadius(
  db: DatabaseSync,
  scanId: string,
  targetPath: string,
  includeTypeOnly = false,
): {
  target: string;
  direct: string[];
  transitive: string[];
  impactedTests: string[];
  impactRatioPct: number;
  blastRadiusScore: number;
  riskNote: string;
} {
  const modRows = db
    .prepare('SELECT path, language, loc, complexity, fan_in, fan_out FROM scan_modules WHERE scan_id = ?')
    .all(scanId) as Array<Record<string, unknown>>;

  const edgeRows = db
    .prepare('SELECT from_path, to_path, kind FROM scan_edges WHERE scan_id = ?')
    .all(scanId) as Array<Record<string, unknown>>;

  const modules: ModuleNodeMetrics[] = modRows.map((r) => ({
    filePath: String(r.path),
    layerTag: String(r.path).split('/')[0] || 'root',
    logicalLoc: Number(r.loc ?? 0),
    commentLines: 0,
    cyclomaticComplexity: Number(r.complexity ?? 1),
    fanIn: Number(r.fan_in ?? 0),
    fanOut: Number(r.fan_out ?? 0),
    contentSha256: '',
  }));

  const edges: DependencyEdge[] = edgeRows.map((r) => ({
    sourcePath: String(r.from_path),
    targetPath: String(r.to_path),
    importKind: mapEdgeKind(String(r.kind)),
  }));

  const res = computeBlastRadius({ modules, edges, changedFiles: [targetPath], includeTypeOnly });
  const totalAffected = res.allImpactedFiles.length;
  const riskNote =
    totalAffected === 0
      ? 'No internal dependents detected; changes look isolated.'
      : res.impactRatioPct >= 30
        ? `High blast radius: ${res.impactRatioPct}% of modules depend directly or transitively on this file.`
        : `Moderate blast radius: ${totalAffected} dependent module(s) may be affected.`;

  return {
    target: targetPath,
    direct: res.directImpacted.map((n) => n.filePath),
    transitive: res.transitiveImpacted.map((n) => n.filePath),
    impactedTests: res.impactedTests,
    impactRatioPct: res.impactRatioPct,
    blastRadiusScore: res.blastRadiusScore,
    riskNote,
  };
}

