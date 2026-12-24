import { streamGitLines } from './git_runner.ts';

export const RECORD_SEP = '\x1e';
export const FIELD_SEP = '\x1f';

export const GIT_LOG_FORMAT = `${RECORD_SEP}%H${FIELD_SEP}%P${FIELD_SEP}%an${FIELD_SEP}%ae${FIELD_SEP}%aI${FIELD_SEP}%cI${FIELD_SEP}%s`;

export interface ParsedFileChange {
  path: string;
  previousPath: string | null;
  additions: number;
  deletions: number;
  isBinary: boolean;
  isRename: boolean;
}

export interface ParsedCommit {
  sha: string;
  parents: string[];
  isMerge: boolean;
  authorName: string;
  authorEmail: string;
  authorDateIso: string;
  authorTzOffset: string;
  committedAtUtc: string;
  subject: string;
  additions: number;
  deletions: number;
  filesChanged: number;
  files: ParsedFileChange[];
}

export interface StreamGitLogOptions {
  cwd: string;
  allowedRoot?: string;
  maxCommits?: number;
  expectedTotalCommits?: number;
  timeoutMs?: number;
  includeNumstat?: boolean;
  rev?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, percent: number) => void;
  onCommit: (commit: ParsedCommit) => void;
}

export function extractTimezoneOffset(isoDate: string): string {
  const clean = String(isoDate || '').trim();
  if (clean.endsWith('Z') || clean.endsWith('z')) return '+0000';
  const match = /([+-])(\d{2}):?(\d{2})$/.exec(clean);
  if (!match) return '+0000';
  return `${match[1]}${match[2]}${match[3]}`;
}

export function normalizeToUtcIso(isoDate: string): string {
  const clean = String(isoDate || '').trim();
  if (!clean) return new Date(0).toISOString();
  const ms = Date.parse(clean);
  if (Number.isNaN(ms)) return new Date(0).toISOString();
  return new Date(ms).toISOString();
}

export function tzOffsetToMinutes(offset: string): number {
  const match = /^([+-])(\d{2})(\d{2})$/.exec(offset.trim());
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

export function shiftUtcIsoToTimezone(utcIso: string, tzOffset: string): Date {
  const ms = Date.parse(utcIso);
  const shiftedMs = (Number.isNaN(ms) ? 0 : ms) + tzOffsetToMinutes(tzOffset) * 60_000;
  return new Date(shiftedMs);
}

/**
 * Expands git numstat rename syntax like:
 * - "src/{old.ts => new.ts}"
 * - "{old => new}/file.ts"
 * - "old.ts => new.ts"
 */
export function resolveRenamedPath(rawPath: string): { path: string; previousPath: string | null; isRename: boolean } {
  const trimmed = rawPath.trim();
  if (!trimmed.includes('=>')) {
    return { path: trimmed.replace(/\\/g, '/'), previousPath: null, isRename: false };
  }

  const braceMatch = /^(.*)\{([^{}]*)\s*=>\s*([^{}]*)\}(.*)$/.exec(trimmed);
  if (braceMatch) {
    const [, prefix, oldMid, newMid, suffix] = braceMatch;
    const oldPath = `${prefix}${oldMid}${suffix}`.replace(/\/+/g, '/').replace(/^\/+/, '');
    const newPath = `${prefix}${newMid}${suffix}`.replace(/\/+/g, '/').replace(/^\/+/, '');
    return {
      path: newPath.replace(/\\/g, '/'),
      previousPath: oldPath.replace(/\\/g, '/'),
      isRename: true,
    };
  }

  const simpleParts = trimmed.split('=>');
  if (simpleParts.length === 2) {
    const oldPath = simpleParts[0].trim().replace(/\\/g, '/');
    const newPath = simpleParts[1].trim().replace(/\\/g, '/');
    return { path: newPath, previousPath: oldPath, isRename: true };
  }

  return { path: trimmed.replace(/\\/g, '/'), previousPath: null, isRename: false };
}

export function parseNumstatLine(line: string): ParsedFileChange | null {
  if (!line) return null;
  const parts = line.split('\t');
  if (parts.length < 3) return null;

  const addRaw = parts[0].trim();
  const delRaw = parts[1].trim();
  const rawPath = parts.slice(2).join('\t');
  if (!rawPath) return null;

  const isBinary = addRaw === '-' || delRaw === '-';
  const additions = isBinary ? 0 : Math.max(0, Number.parseInt(addRaw, 10) || 0);
  const deletions = isBinary ? 0 : Math.max(0, Number.parseInt(delRaw, 10) || 0);
  const renamed = resolveRenamedPath(rawPath);

  return {
    path: renamed.path,
    previousPath: renamed.previousPath,
    additions,
    deletions,
    isBinary,
    isRename: renamed.isRename,
  };
}

export function parseCommitHeaderLine(line: string): ParsedCommit | null {
  const clean = line.startsWith(RECORD_SEP) ? line.slice(1) : line;
  const parts = clean.split(FIELD_SEP);
  if (parts.length < 7) return null;

  const sha = parts[0].trim();
  if (!/^[0-9a-f]{7,64}$/i.test(sha)) return null;

  const parents = parts[1].trim() ? parts[1].trim().split(/\s+/).filter(Boolean) : [];
  const authorName = parts[2].trim() || 'Unknown';
  const authorEmail = parts[3].trim().toLowerCase();
  const authorDateIso = parts[4].trim();
  const committerDateIso = parts[5].trim() || authorDateIso;
  const subject = parts.slice(6).join(' ').trim().slice(0, 300);

  return {
    sha,
    parents,
    isMerge: parents.length > 1,
    authorName,
    authorEmail,
    authorDateIso,
    authorTzOffset: extractTimezoneOffset(authorDateIso || committerDateIso),
    committedAtUtc: normalizeToUtcIso(authorDateIso || committerDateIso),
    subject,
    additions: 0,
    deletions: 0,
    filesChanged: 0,
    files: [],
  };
}

function finalizeCommit(commit: ParsedCommit): ParsedCommit {
  let additions = 0;
  let deletions = 0;
  for (const f of commit.files) {
    additions += f.additions;
    deletions += f.deletions;
  }
  commit.additions = additions;
  commit.deletions = deletions;
  commit.filesChanged = commit.files.length;
  return commit;
}

export async function streamGitLog(options: StreamGitLogOptions): Promise<{ parsedCount: number; truncated: boolean }> {
  const maxCommits = Math.max(1, Math.min(100_000, options.maxCommits ?? 5_000));
  const includeNumstat = options.includeNumstat !== false;
  const rev = options.rev?.trim() || 'HEAD';
  const args = [
    'log',
    rev,
    '-n',
    String(maxCommits),
    `--format=${GIT_LOG_FORMAT}`,
  ];
  if (includeNumstat) {
    args.push('--numstat', '-M');
  }

  let current: ParsedCommit | null = null;
  let parsedCount = 0;
  const totalEst = Math.max(1, Math.min(maxCommits, options.expectedTotalCommits || maxCommits));

  const flushCurrent = (): void => {
    if (!current) return;
    parsedCount += 1;
    options.onCommit(finalizeCommit(current));
    current = null;
    if (options.onProgress && (parsedCount === 1 || parsedCount % 25 === 0 || parsedCount === totalEst)) {
      const pct = Math.min(99, Math.round((parsedCount / totalEst) * 100));
      options.onProgress(parsedCount, totalEst, pct);
    }
  };

  const res = await streamGitLines(args, {
    cwd: options.cwd,
    allowedRoot: options.allowedRoot,
    timeoutMs: options.timeoutMs ?? 90_000,
    signal: options.signal,
    onLine: (line) => {
      if (line.startsWith(RECORD_SEP)) {
        flushCurrent();
        current = parseCommitHeaderLine(line);
        return;
      }
      if (!current || !includeNumstat || !line.trim()) return;
      const change = parseNumstatLine(line);
      if (change) {
        current.files.push(change);
      }
    },
  });

  flushCurrent();
  if (options.onProgress) options.onProgress(parsedCount, Math.max(parsedCount, 1), 100);
  return { parsedCount, truncated: res.truncated };
}

export function detectPrimaryTimezone(commits: Array<{ authorTzOffset: string }>): string {
  const counts = new Map<string, number>();
  for (const c of commits) {
    const tz = c.authorTzOffset || '+0000';
    counts.set(tz, (counts.get(tz) ?? 0) + 1);
  }
  let bestTz = '+0000';
  let bestCount = 0;
  for (const [tz, count] of counts.entries()) {
    if (count > bestCount) {
      bestTz = tz;
      bestCount = count;
    }
  }
  return bestTz;
}

export function parseDiffNumstatOutput(stdout: string): ParsedFileChange[] {
  const items: ParsedFileChange[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parsed = parseNumstatLine(line);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function parseForEachRefLines(stdout: string): Array<{
  name: string;
  sha: string;
  dateIso: string;
  objectType: string;
}> {
  const items: Array<{ name: string; sha: string; dateIso: string; objectType: string }> = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split(FIELD_SEP);
    if (parts.length < 3) continue;
    const name = parts[0].trim();
    const sha = parts[1].trim();
    const dateIso = parts[2].trim();
    const objectType = parts[3]?.trim() || 'commit';
    if (!name || !sha) continue;
    items.push({ name, sha, dateIso: normalizeToUtcIso(dateIso), objectType });
  }
  return items;
}

export function parseCommitSizeBucket(totalLinesChanged: number): 'xs' | 's' | 'm' | 'l' | 'xl' {
  if (totalLinesChanged <= 10) return 'xs';
  if (totalLinesChanged <= 50) return 's';
  if (totalLinesChanged <= 250) return 'm';
  if (totalLinesChanged <= 1000) return 'l';
  return 'xl';
}

export function classifyCommitSubjectQuality(subject: string): {
  isShort: boolean;
  isWip: boolean;
  isConventional: boolean;
  isMergeStyle: boolean;
} {
  const clean = subject.trim();
  const lower = clean.toLowerCase();
  const isShort = clean.length > 0 && clean.length < 10;
  const isWip = /\b(wip|tmp|temp|fixup!|squash!|asdf|todo)\b/i.test(clean);
  const isConventional = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]+\))?!?:\s+.+/.test(clean);
  const isMergeStyle = lower.startsWith('merge ') || lower.startsWith('pull request ');
  return { isShort, isWip, isConventional, isMergeStyle };
}

export function buildShortSha(sha: string): string {
  return String(sha || '').slice(0, 7);
}

