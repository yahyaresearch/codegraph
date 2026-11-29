import type { ModuleNodeMetrics, SnapshotReport } from './types.ts';

export interface CouplingReportEntry {
  filePath: string;
  layerTag: string;
  instabilityIndex: number; // Robert C. Martin I = Ce / (Ca + Ce), range [0, 1]
  riskHotspotScore: number; // cyclomaticComplexity * (1 + fanIn)
  isOrphan: boolean;
}

export interface ProjectHealthSummary {
  projectName: string;
  commitSha: string;
  averageComplexity: number;
  commentDensityPct: number;
  maxInstabilityModule: string | null;
  topHotspots: CouplingReportEntry[];
  orphanModules: string[];
}

/**
 * Computes Martin's Instability metric `Ce / (Ca + Ce)` for each module.
 * Modules with `fanIn = 0` and `fanOut = 0` are stable leaf/standalone units (0).
 */
export function computeInstabilityIndex(fanIn: number, fanOut: number): number {
  const totalCoupling = fanIn + fanOut;
  if (totalCoupling === 0) {
    return 0;
  }
  return Number((fanOut / totalCoupling).toFixed(4));
}

/**
 * Ranks modules by maintenance risk (complexity weighted by how many downstream
 * modules depend on them) and identifies unreferenced orphan files.
 */
export function buildProjectHealthSummary(
  report: SnapshotReport,
  topLimit: number = 5,
): ProjectHealthSummary {
  const entries: CouplingReportEntry[] = report.modules.map((mod: ModuleNodeMetrics) => ({
    filePath: mod.filePath,
    layerTag: mod.layerTag,
    instabilityIndex: computeInstabilityIndex(mod.fanIn, mod.fanOut),
    riskHotspotScore: mod.cyclomaticComplexity * (1 + mod.fanIn),
    isOrphan: mod.fanIn === 0 && mod.fanOut === 0 && mod.layerTag !== 'tests',
  }));

  const sortedHotspots = [...entries].sort((a, b) => {
    if (b.riskHotspotScore !== a.riskHotspotScore) {
      return b.riskHotspotScore - a.riskHotspotScore;
    }
    return a.filePath.localeCompare(b.filePath);
  });

  const orphanModules = entries
    .filter((e) => e.isOrphan)
    .map((e) => e.filePath)
    .sort();

  const totalComplexity = report.modules.reduce((s, m) => s + m.cyclomaticComplexity, 0);
  const averageComplexity =
    report.modules.length > 0 ? Number((totalComplexity / report.modules.length).toFixed(2)) : 0;

  const totalLines = report.run.totalLogicalLoc + report.run.totalCommentLines;
  const commentDensityPct =
    totalLines > 0 ? Number(((report.run.totalCommentLines / totalLines) * 100).toFixed(2)) : 0;

  let maxInstabilityModule: string | null = null;
  let maxInstability = -1;
  for (const e of entries) {
    if (e.instabilityIndex > maxInstability) {
      maxInstability = e.instabilityIndex;
      maxInstabilityModule = e.filePath;
    }
  }

  return {
    projectName: report.run.projectName,
    commitSha: report.run.commitSha,
    averageComplexity,
    commentDensityPct,
    maxInstabilityModule,
    topHotspots: sortedHotspots.slice(0, topLimit),
    orphanModules,
  };
}

/**
 * Formats a persisted analysis snapshot and health summary into a deterministic
 * Markdown summary suitable for automated PR quality comments.
 */
export function formatMarkdownHealthReport(report: SnapshotReport): string {
  const health = buildProjectHealthSummary(report);
  const lines: string[] = [
    `# CodeGraph Report: ${report.run.projectName} (${report.run.commitSha})`,
    `- Files Analyzed: ${report.run.totalFiles}`,
    `- Logical LOC: ${report.run.totalLogicalLoc} | Comment Lines: ${report.run.totalCommentLines} (${health.commentDensityPct}%)`,
    `- Average Cyclomatic Complexity: ${health.averageComplexity}`,
    `- Circular Dependencies: ${report.run.cycleCount} | Rule Violations: ${report.run.violationCount}`,
    '',
    '## Top Maintenance Hotspots',
  ];

  for (const spot of health.topHotspots) {
    lines.push(
      `- \`${spot.filePath}\` [${spot.layerTag}] — hotspot=${spot.riskHotspotScore}, instability=${spot.instabilityIndex}`,
    );
  }

  if (health.orphanModules.length > 0) {
    lines.push('', '## Orphan Modules', ...health.orphanModules.map((f) => `- \`${f}\``));
  }

  return lines.join('\n');
}

