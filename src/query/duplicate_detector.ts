import { createHash } from 'node:crypto';
import type {
  DuplicateBlockCluster,
  DuplicateDetectionReport,
  DuplicateOccurrence,
} from '../types.ts';

interface NormalizedLine {
  lineNumber: number;
  normalized: string;
  raw: string;
}

function normalizeSourceLines(source: string): NormalizedLine[] {
  const rawLines = source.split(/\r?\n/);
  const result: NormalizedLine[] = [];
  let inBlockComment = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    let text = rawLines[i];
    if (inBlockComment) {
      const endIdx = text.indexOf('*/');
      if (endIdx === -1) continue;
      text = text.slice(endIdx + 2);
      inBlockComment = false;
    }

    let cleaned = '';
    let pos = 0;
    while (pos < text.length) {
      if (text[pos] === '/' && text[pos + 1] === '*') {
        const closeIdx = text.indexOf('*/', pos + 2);
        if (closeIdx === -1) { inBlockComment = true; break; }
        pos = closeIdx + 2;
        continue;
      }
      if (text[pos] === '/' && text[pos + 1] === '/') break;
      cleaned += text[pos];
      pos += 1;
    }

    const collapsed = cleaned.replace(/\s+/g, ' ').trim();
    if (!collapsed || collapsed === '{' || collapsed === '}' || collapsed === '};' || collapsed === '});' || collapsed.startsWith('import ')) {
      continue;
    }
    result.push({ lineNumber: i + 1, normalized: collapsed, raw: rawLines[i] });
  }

  return result;
}

function fingerprintWindow(lines: NormalizedLine[]): string {
  let fnv = 0x811c9dc5;
  const joined: string[] = [];
  for (const item of lines) {
    joined.push(item.normalized);
    for (let i = 0; i < item.normalized.length; i += 1) {
      fnv ^= item.normalized.charCodeAt(i);
      fnv = Math.imul(fnv, 0x01000193);
    }
  }
  const digest = createHash('sha256').update(joined.join('\n')).digest('hex').slice(0, 12);
  return `${(fnv >>> 0).toString(16).padStart(8, '0')}-${digest}`;
}

export interface DuplicateDetectorOptions {
  windowLines?: number;
  minTokenCount?: number;
}

/**
 * Detects copied code blocks across workspace files using rolling normalized
 * line-shingle fingerprints and merges adjacent overlapping matches.
 */
export function detectDuplicateCodeBlocks(
  files: Record<string, string>,
  options: DuplicateDetectorOptions = {},
): DuplicateDetectionReport {
  const windowLines = Math.max(3, options.windowLines ?? 5);
  const minTokenCount = options.minTokenCount ?? 18;
  const normalizedByFile = new Map<string, NormalizedLine[]>();
  let totalLogicalLinesScanned = 0;

  for (const [rawPath, content] of Object.entries(files)) {
    const lines = normalizeSourceLines(content);
    normalizedByFile.set(rawPath.replace(/\\/g, '/'), lines);
    totalLogicalLinesScanned += lines.length;
  }

  interface RawHit {
    filePath: string;
    normStartIdx: number;
    normEndIdx: number;
    startLine: number;
    endLine: number;
    tokenCount: number;
    snippetPreview: string;
  }

  const buckets = new Map<string, RawHit[]>();
  for (const [filePath, lines] of normalizedByFile.entries()) {
    if (lines.length < windowLines) continue;
    for (let i = 0; i <= lines.length - windowLines; i += 1) {
      const slice = lines.slice(i, i + windowLines);
      const tokenCount = slice.reduce(
        (sum, l) => sum + l.normalized.split(/[^A-Za-z0-9_$]+/).filter(Boolean).length,
        0,
      );
      if (tokenCount < minTokenCount) continue;

      const fp = fingerprintWindow(slice);
      const list = buckets.get(fp) ?? [];
      list.push({
        filePath,
        normStartIdx: i,
        normEndIdx: i + windowLines - 1,
        startLine: slice[0].lineNumber,
        endLine: slice[slice.length - 1].lineNumber,
        tokenCount,
        snippetPreview: slice.slice(0, 3).map((l) => l.raw.trim()).join(' | '),
      });
      buckets.set(fp, list);
    }
  }

  const rawClusters: DuplicateBlockCluster[] = [];
  for (const [fingerprint, hits] of buckets.entries()) {
    const nonOverlapping: RawHit[] = [];
    for (const hit of hits) {
      const overlaps = nonOverlapping.some(
        (e) => e.filePath === hit.filePath && !(hit.normEndIdx < e.normStartIdx || hit.normStartIdx > e.normEndIdx),
      );
      if (!overlaps) nonOverlapping.push(hit);
    }
    if (nonOverlapping.length < 2) continue;

    const occurrences: DuplicateOccurrence[] = nonOverlapping
      .map((h) => ({ filePath: h.filePath, startLine: h.startLine, endLine: h.endLine, snippetPreview: h.snippetPreview }))
      .sort((a, b) => a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine);

    rawClusters.push({
      fingerprint,
      lineCount: windowLines,
      tokenCount: Math.round(nonOverlapping.reduce((s, h) => s + h.tokenCount, 0) / nonOverlapping.length),
      wastedLines: windowLines * (occurrences.length - 1),
      occurrences,
    });
  }

  const clusters = mergeAdjacentClusters(rawClusters);
  const duplicatedLineSet = new Set<string>();
  for (const cluster of clusters) {
    for (let idx = 1; idx < cluster.occurrences.length; idx += 1) {
      const occ = cluster.occurrences[idx];
      for (let ln = occ.startLine; ln <= occ.endLine; ln += 1) duplicatedLineSet.add(`${occ.filePath}:${ln}`);
    }
  }

  const duplicatedLinesCount = duplicatedLineSet.size;
  return {
    windowLines,
    totalLogicalLinesScanned,
    duplicatedLinesCount,
    duplicationPct: totalLogicalLinesScanned > 0 ? Number(((duplicatedLinesCount / totalLogicalLinesScanned) * 100).toFixed(2)) : 0,
    clusters: clusters.sort((a, b) => b.wastedLines - a.wastedLines),
  };
}

function mergeAdjacentClusters(clusters: DuplicateBlockCluster[]): DuplicateBlockCluster[] {
  if (clusters.length <= 1) return clusters;
  const seen = new Set<string>();
  const filtered: DuplicateBlockCluster[] = [];

  for (const cluster of clusters.sort((a, b) => a.occurrences[0].startLine - b.occurrences[0].startLine)) {
    const filePairKey = cluster.occurrences.map((o) => o.filePath).join('|');
    const prev = filtered.find((ex) => {
      if (ex.occurrences.length !== cluster.occurrences.length) return false;
      if (ex.occurrences.map((o) => o.filePath).join('|') !== filePairKey) return false;
      return ex.occurrences.every((eo, idx) => cluster.occurrences[idx].startLine <= eo.endLine + 2 && cluster.occurrences[idx].endLine >= eo.startLine);
    });

    if (prev) {
      for (let idx = 0; idx < prev.occurrences.length; idx += 1) {
        prev.occurrences[idx].startLine = Math.min(prev.occurrences[idx].startLine, cluster.occurrences[idx].startLine);
        prev.occurrences[idx].endLine = Math.max(prev.occurrences[idx].endLine, cluster.occurrences[idx].endLine);
      }
      const span = Math.max(prev.lineCount, prev.occurrences[0].endLine - prev.occurrences[0].startLine + 1);
      prev.lineCount = span;
      prev.wastedLines = span * (prev.occurrences.length - 1);
      continue;
    }

    const dedupeKey = cluster.occurrences.map((o) => `${o.filePath}:${o.startLine}-${o.endLine}`).join('|');
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      filtered.push({ ...cluster, occurrences: cluster.occurrences.map((o) => ({ ...o })) });
    }
  }
  return filtered;
}
