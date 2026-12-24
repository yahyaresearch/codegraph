import type { FileKind } from './file_classifier.ts';
import type { ExtractedComment } from './comment_extractor.ts';
import type { SecretFinding } from './secret_scanner.ts';
import type { RiskFinding } from './risk_scanner.ts';

export interface ScannedFileSummary {
  path: string;
  language: string;
  kind: FileKind;
  size: number;
  lines: number;
  blankLines: number;
  commentLines: number;
  mtimeMs: number;
}

export interface ScanSummary {
  totalFiles: number;
  totalBytes: number;
  totalLines: number;
  blankLines: number;
  commentLines: number;
  commentDensityPct: number;
  testToSourceRatio: number;
  licenseDetected: string;
  readmePreview: string;
  oldestMtimeMs: number | null;
  newestMtimeMs: number | null;
  languages: Record<string, { files: number; lines: number; bytes: number }>;
  kinds: Record<string, number>;
  tags: Record<string, number>;
  secretsBySeverity: Record<string, number>;
  risksByCategory: Record<string, number>;
  risksBySeverity: Record<string, number>;
  biggestFiles: Array<{ path: string; language: string; lines: number; size: number }>;
}

const LICENSE_SIGNATURES: Array<{ name: string; re: RegExp }> = [
  { name: 'MIT', re: /permission is hereby granted, free of charge/i },
  { name: 'Apache-2.0', re: /apache license\s*,?\s*version 2\.0/i },
  { name: 'GPL-3.0', re: /gnu general public license\s+version 3/i },
  { name: 'GPL-2.0', re: /gnu general public license\s+version 2/i },
  { name: 'BSD-3-Clause', re: /neither the name of.*nor the names of its contributors/i },
  { name: 'BSD-2-Clause', re: /redistributions of source code must retain/i },
  { name: 'ISC', re: /permission to use, copy, modify, and\/or distribute this software/i },
  { name: 'MPL-2.0', re: /mozilla public license version 2\.0/i },
  { name: 'Unlicense', re: /this is free and unencumbered software released into the public domain/i },
];

export function detectLicenseName(text: string): string {
  for (const sig of LICENSE_SIGNATURES) {
    if (sig.re.test(text)) return sig.name;
  }
  return text.trim().length > 20 ? 'Custom / Unknown' : 'None detected';
}

export function buildScanSummary(params: {
  files: ScannedFileSummary[];
  comments: ExtractedComment[];
  secrets: SecretFinding[];
  risks: RiskFinding[];
  licenseText?: string;
  readmeText?: string;
}): ScanSummary {
  const languages: Record<string, { files: number; lines: number; bytes: number }> = {};
  const kinds: Record<string, number> = {};
  const tags: Record<string, number> = {};
  const secretsBySeverity: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  const risksByCategory: Record<string, number> = {};
  const risksBySeverity: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };

  let totalBytes = 0;
  let totalLines = 0;
  let blankLines = 0;
  let commentLines = 0;
  let sourceCount = 0;
  let testCount = 0;
  let oldestMtimeMs: number | null = null;
  let newestMtimeMs: number | null = null;

  for (const f of params.files) {
    totalBytes += f.size;
    totalLines += f.lines;
    blankLines += f.blankLines;
    commentLines += f.commentLines;

    if (!languages[f.language]) languages[f.language] = { files: 0, lines: 0, bytes: 0 };
    languages[f.language].files += 1;
    languages[f.language].lines += f.lines;
    languages[f.language].bytes += f.size;

    kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    if (f.kind === 'source') sourceCount += 1;
    if (f.kind === 'test') testCount += 1;

    if (f.mtimeMs > 0) {
      if (oldestMtimeMs === null || f.mtimeMs < oldestMtimeMs) oldestMtimeMs = f.mtimeMs;
      if (newestMtimeMs === null || f.mtimeMs > newestMtimeMs) newestMtimeMs = f.mtimeMs;
    }
  }

  for (const c of params.comments) {
    if (c.tag !== 'none') tags[c.tag] = (tags[c.tag] ?? 0) + 1;
  }
  for (const s of params.secrets) {
    secretsBySeverity[s.severity] = (secretsBySeverity[s.severity] ?? 0) + 1;
  }
  for (const r of params.risks) {
    risksByCategory[r.category] = (risksByCategory[r.category] ?? 0) + 1;
    risksBySeverity[r.severity] = (risksBySeverity[r.severity] ?? 0) + 1;
  }

  const codeLines = Math.max(0, totalLines - blankLines);
  const commentDensityPct = codeLines > 0 ? Number(((commentLines / codeLines) * 100).toFixed(2)) : 0;
  const testToSourceRatio = sourceCount > 0 ? Number((testCount / sourceCount).toFixed(2)) : 0;

  const biggestFiles = [...params.files]
    .filter((f) => f.kind !== 'binary')
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 10)
    .map((f) => ({ path: f.path, language: f.language, lines: f.lines, size: f.size }));

  return {
    totalFiles: params.files.length,
    totalBytes,
    totalLines,
    blankLines,
    commentLines,
    commentDensityPct,
    testToSourceRatio,
    licenseDetected: params.licenseText ? detectLicenseName(params.licenseText) : 'None detected',
    readmePreview: params.readmeText ? params.readmeText.slice(0, 2000) : '',
    oldestMtimeMs,
    newestMtimeMs,
    languages,
    kinds,
    tags,
    secretsBySeverity,
    risksByCategory,
    risksBySeverity,
    biggestFiles,
  };
}

