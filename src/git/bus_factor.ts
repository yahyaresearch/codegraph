import type { ContributorStatRecord } from './contributor_stats.ts';

export interface FileStatInput {
  path: string;
  commits: number;
  authors: number;
  topAuthorKey: string;
  topAuthorShare: number;
  lastChangedAt: string;
  churn: number;
}

export interface RiskyOwnedFile {
  path: string;
  ownerKey: string;
  ownerName: string;
  ownerSharePct: number;
  commits: number;
  complexity: number;
  dependents: number;
  riskScore: number;
  recommendation: string;
}

export interface FolderOwnershipSummary {
  folder: string;
  fileCount: number;
  totalCommits: number;
  topOwnerKey: string;
  topOwnerName: string;
  topOwnerSharePct: number;
  singleOwnerFiles: number;
}

export interface BusFactorResult {
  projectBusFactor: number;
  riskLevel: 'critical' | 'high' | 'moderate' | 'healthy';
  summary: string;
  thresholdPct: number;
  minCommits: number;
  singleOwnerFileCount: number;
  riskyFiles: RiskyOwnedFile[];
  folders: FolderOwnershipSummary[];
  recommendations: string[];
}

export function topFolderOf(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  if (parts.length <= 1) return '(root)';
  if (parts.length >= 3 && (parts[0] === 'src' || parts[0] === 'packages' || parts[0] === 'apps')) {
    return `${parts[0]}/${parts[1]}`;
  }
  return parts[0];
}

export function computeBusFactor(params: {
  fileStats: FileStatInput[];
  contributors: ContributorStatRecord[];
  analysisMap: Map<string, { complexity: number; fanIn: number }>;
  thresholdPct?: number;
  minCommits?: number;
}): BusFactorResult {
  const thresholdPct = Math.max(50, Math.min(100, params.thresholdPct ?? 80));
  const minCommits = Math.max(1, params.minCommits ?? 5);
  const nameByKey = new Map(params.contributors.map((c) => [c.authorKey, c.name]));

  // Smallest number of human contributors covering 50% of all commits.
  const humans = params.contributors.filter((c) => !c.isBot && c.commits > 0).sort((a, b) => b.commits - a.commits);
  const totalHumanCommits = humans.reduce((s, c) => s + c.commits, 0);
  let projectBusFactor = 0;
  let covered = 0;
  for (const h of humans) {
    covered += h.commits;
    projectBusFactor += 1;
    if (totalHumanCommits > 0 && covered / totalHumanCommits >= 0.5) break;
  }

  let riskLevel: BusFactorResult['riskLevel'] = 'healthy';
  if (projectBusFactor <= 1) riskLevel = 'critical';
  else if (projectBusFactor === 2) riskLevel = 'high';
  else if (projectBusFactor === 3) riskLevel = 'moderate';

  const riskyFiles: RiskyOwnedFile[] = [];
  const folderAgg = new Map<string, {
    fileCount: number;
    totalCommits: number;
    singleOwnerFiles: number;
    ownerWeight: Map<string, number>;
  }>();

  for (const f of params.fileStats) {
    const folder = topFolderOf(f.path);
    const fg = folderAgg.get(folder) ?? { fileCount: 0, totalCommits: 0, singleOwnerFiles: 0, ownerWeight: new Map() };
    fg.fileCount += 1;
    fg.totalCommits += f.commits;
    fg.ownerWeight.set(f.topAuthorKey, (fg.ownerWeight.get(f.topAuthorKey) ?? 0) + f.commits);

    const isConcentrated = f.commits >= minCommits && f.topAuthorShare >= thresholdPct;
    if (isConcentrated) {
      fg.singleOwnerFiles += 1;
      const metrics = params.analysisMap.get(f.path) ?? { complexity: 0, fanIn: 0 };
      const ownerName = nameByKey.get(f.topAuthorKey) ?? 'Unknown';
      const riskScore = Number(
        ((f.topAuthorShare / 100) * (1 + metrics.complexity * 0.08 + metrics.fanIn * 0.25 + Math.log2(f.commits + 1) * 0.5)).toFixed(2),
      );
      const recommendation = metrics.fanIn >= 3
        ? `Pair a second developer on ${f.path} (${metrics.fanIn} dependents rely on it).`
        : metrics.complexity >= 15
          ? `Document and refactor ${f.path} with a reviewer (complexity ${metrics.complexity}).`
          : `Add a co-reviewer for future changes to ${f.path}.`;
      riskyFiles.push({
        path: f.path,
        ownerKey: f.topAuthorKey,
        ownerName,
        ownerSharePct: f.topAuthorShare,
        commits: f.commits,
        complexity: metrics.complexity,
        dependents: metrics.fanIn,
        riskScore,
        recommendation,
      });
    }
    folderAgg.set(folder, fg);
  }

  riskyFiles.sort((a, b) => b.riskScore - a.riskScore || b.ownerSharePct - a.ownerSharePct);

  const folders: FolderOwnershipSummary[] = [...folderAgg.entries()]
    .map(([folder, fg]) => {
      let topOwnerKey = '';
      let topWeight = 0;
      for (const [k, w] of fg.ownerWeight.entries()) {
        if (w > topWeight) { topOwnerKey = k; topWeight = w; }
      }
      return {
        folder,
        fileCount: fg.fileCount,
        totalCommits: fg.totalCommits,
        topOwnerKey,
        topOwnerName: nameByKey.get(topOwnerKey) ?? 'Unknown',
        topOwnerSharePct: fg.totalCommits > 0 ? Number(((topWeight / fg.totalCommits) * 100).toFixed(1)) : 0,
        singleOwnerFiles: fg.singleOwnerFiles,
      };
    })
    .sort((a, b) => b.totalCommits - a.totalCommits)
    .slice(0, 40);

  const recommendations: string[] = [];
  if (projectBusFactor <= 1 && humans.length > 0) {
    recommendations.push(`Over half of commits belong to ${humans[0].name}. Assign backup reviewers to core modules.`);
  }
  for (const rf of riskyFiles.slice(0, 4)) {
    recommendations.push(rf.recommendation);
  }
  for (const f of folders.filter((x) => x.topOwnerSharePct >= thresholdPct && x.totalCommits >= minCommits).slice(0, 2)) {
    recommendations.push(`Document folder "${f.folder}" (${f.topOwnerSharePct}% owned by ${f.topOwnerName}).`);
  }

  const summary = projectBusFactor === 0
    ? 'Not enough non-bot commit history to estimate bus factor.'
    : projectBusFactor === 1
      ? `Bus factor is 1 (critical): a single contributor (${humans[0]?.name ?? 'Unknown'}) accounts for 50%+ of commits.`
      : `Bus factor is ${projectBusFactor} (${riskLevel}): ${projectBusFactor} contributors cover 50%+ of commits, with ${riskyFiles.length} concentrated file(s).`;

  return {
    projectBusFactor,
    riskLevel,
    summary,
    thresholdPct,
    minCommits,
    singleOwnerFileCount: riskyFiles.length,
    riskyFiles: riskyFiles.slice(0, 80),
    folders,
    recommendations: [...new Set(recommendations)].slice(0, 8),
  };
}

