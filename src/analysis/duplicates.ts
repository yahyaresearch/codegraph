import { detectDuplicateCodeBlocks } from '../query/duplicate_detector.ts';

export interface DuplicateGroupOccurrence {
  groupId: string;
  path: string;
  lineStart: number;
  lineEnd: number;
  tokenCount: number;
  similarity: number;
}

export interface DuplicateAnalysisSummary {
  duplicationPct: number;
  duplicatedLinesCount: number;
  groupCount: number;
  occurrences: DuplicateGroupOccurrence[];
}

export function findDuplicateBlocks(params: {
  files: Record<string, string>;
  fileKindsByPath: Record<string, string>;
  windowLines?: number;
  skipTests?: boolean;
}): DuplicateAnalysisSummary {
  const skipTests = params.skipTests ?? true;
  const eligible: Record<string, string> = {};

  for (const [filePath, content] of Object.entries(params.files)) {
    const kind = params.fileKindsByPath[filePath] ?? 'source';
    if (kind === 'binary' || kind === 'vendor' || kind === 'generated' || kind === 'docs' || kind === 'config') {
      continue;
    }
    if (skipTests && kind === 'test') continue;
    eligible[filePath] = content;
  }

  if (Object.keys(eligible).length === 0) {
    return { duplicationPct: 0, duplicatedLinesCount: 0, groupCount: 0, occurrences: [] };
  }

  // Reuse the tested rolling-shingle detector in src/query/duplicate_detector.ts.
  const report = detectDuplicateCodeBlocks(eligible, {
    windowLines: Math.max(4, params.windowLines ?? 6),
    minTokenCount: 18,
  });

  const occurrences: DuplicateGroupOccurrence[] = [];
  for (let i = 0; i < report.clusters.length; i += 1) {
    const cluster = report.clusters[i];
    const groupId = `dup-${i + 1}`;
    for (const occ of cluster.occurrences) {
      occurrences.push({
        groupId,
        path: occ.filePath,
        lineStart: occ.startLine,
        lineEnd: occ.endLine,
        tokenCount: cluster.tokenCount,
        similarity: 100,
      });
    }
  }

  return {
    duplicationPct: report.duplicationPct,
    duplicatedLinesCount: report.duplicatedLinesCount,
    groupCount: report.clusters.length,
    occurrences,
  };
}

