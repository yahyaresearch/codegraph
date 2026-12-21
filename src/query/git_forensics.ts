import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface GitCommitEntry {
  sha: string;
  shortSha: string;
  authorName: string;
  authorEmail: string;
  committedAt: string;
  subject: string;
}

export interface CommitterSummary {
  authorName: string;
  authorEmail: string;
  commitCount: number;
  sharePct: number;
  firstCommitAt: string;
  lastCommitAt: string;
}

export interface GitRepoForensics {
  repoPath: string;
  totalCommits: number;
  firstCommitAt: string | null;
  lastCommitAt: string | null;
  committers: CommitterSummary[];
  recentCommits: GitCommitEntry[];
}

export interface ExtractedCommentMatch {
  filePath: string;
  lineNumber: number;
  kind: 'LINE' | 'BLOCK' | 'HASH';
  text: string;
}

export interface LineBreakdownSummary {
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
  functionsDetected: string[];
  importsDetected: string[];
  comments: ExtractedCommentMatch[];
}

/**
 * Inspects a local or cloned Git repository to extract commit history,
 * contributor breakdown, and repository age span.
 */
export function inspectGitRepository(repoPath: string, maxCommits: number = 100): GitRepoForensics {
  const gitDir = join(repoPath, '.git');
  if (!existsSync(repoPath) || !existsSync(gitDir)) {
    throw new Error(`Not a valid git repository: ${repoPath}`);
  }

  const limit = Math.max(1, Math.min(500, maxCommits));
  const rawLog = execFileSync(
    'git',
    ['log', `-n`, String(limit), '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s'],
    { cwd: repoPath, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
  ).trim();

  const commits: GitCommitEntry[] = [];
  if (rawLog.length > 0) {
    for (const line of rawLog.split(/\r?\n/)) {
      const parts = line.split('\x1f');
      if (parts.length < 6) {
        continue;
      }
      commits.push({
        sha: parts[0],
        shortSha: parts[1],
        authorName: parts[2],
        authorEmail: parts[3],
        committedAt: parts[4],
        subject: parts[5],
      });
    }
  }

  const totalCommitsRaw = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
    cwd: repoPath,
    encoding: 'utf8',
  }).trim();
  const totalCommits = Number(totalCommitsRaw) || commits.length;

  const committerMap = new Map<
    string,
    {
      authorName: string;
      authorEmail: string;
      commitCount: number;
      firstCommitAt: string;
      lastCommitAt: string;
    }
  >();

  for (const c of commits) {
    const key = `${c.authorName}|${c.authorEmail}`.toLowerCase();
    const existing = committerMap.get(key);
    if (!existing) {
      committerMap.set(key, {
        authorName: c.authorName,
        authorEmail: c.authorEmail,
        commitCount: 1,
        firstCommitAt: c.committedAt,
        lastCommitAt: c.committedAt,
      });
    } else {
      existing.commitCount += 1;
      if (c.committedAt < existing.firstCommitAt) {
        existing.firstCommitAt = c.committedAt;
      }
      if (c.committedAt > existing.lastCommitAt) {
        existing.lastCommitAt = c.committedAt;
      }
    }
  }

  const denom = commits.length || 1;
  const committers: CommitterSummary[] = [...committerMap.values()]
    .map((entry) => ({
      ...entry,
      sharePct: Number(((entry.commitCount / denom) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.commitCount - a.commitCount);

  return {
    repoPath,
    totalCommits,
    firstCommitAt: commits.length > 0 ? commits[commits.length - 1].committedAt : null,
    lastCommitAt: commits.length > 0 ? commits[0].committedAt : null,
    committers,
    recentCommits: commits,
  };
}

/**
 * Extracts and optionally filters all comments (`//`, `/* ... * /`, `#`) with exact
 * file paths and 1-based line numbers across one or more source files.
 */
export function searchCommentsAcrossFiles(
  files: Record<string, string>,
  query: string = '',
): ExtractedCommentMatch[] {
  const normalizedQuery = query.trim().toLowerCase();
  const matches: ExtractedCommentMatch[] = [];

  for (const [filePath, content] of Object.entries(files)) {
    const lines = content.split(/\r?\n/);
    let inBlock = false;

    for (let i = 0; i < lines.length; i += 1) {
      const lineNum = i + 1;
      const trimmed = lines[i].trim();

      if (inBlock) {
        matches.push({ filePath, lineNumber: lineNum, kind: 'BLOCK', text: trimmed });
        if (trimmed.includes('*/')) {
          inBlock = false;
        }
        continue;
      }

      if (trimmed.startsWith('/*')) {
        matches.push({ filePath, lineNumber: lineNum, kind: 'BLOCK', text: trimmed });
        if (!trimmed.includes('*/')) {
          inBlock = true;
        }
        continue;
      }

      const lineCommentIdx = trimmed.indexOf('//');
      if (lineCommentIdx !== -1) {
        matches.push({
          filePath,
          lineNumber: lineNum,
          kind: 'LINE',
          text: trimmed.slice(lineCommentIdx),
        });
        continue;
      }

      if (trimmed.startsWith('#')) {
        matches.push({ filePath, lineNumber: lineNum, kind: 'HASH', text: trimmed });
      }
    }
  }

  if (!normalizedQuery) {
    return matches;
  }
  return matches.filter(
    (m) =>
      m.text.toLowerCase().includes(normalizedQuery) ||
      m.filePath.toLowerCase().includes(normalizedQuery),
  );
}

/**
 * Produces a plain-English line-by-line breakdown of pasted or single-file code.
 */
export function summarizePastedCode(filePath: string, content: string): LineBreakdownSummary {
  const lines = content.split(/\r?\n/);
  let codeLines = 0;
  let commentLines = 0;
  let blankLines = 0;
  const functionsDetected: string[] = [];
  const importsDetected: string[] = [];

  const comments = searchCommentsAcrossFiles({ [filePath]: content });
  const commentLineSet = new Set(comments.map((c) => c.lineNumber));

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = lines[i].trim();
    if (trimmed.length === 0) {
      blankLines += 1;
    } else if (commentLineSet.has(lineNum) && (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#'))) {
      commentLines += 1;
    } else {
      codeLines += 1;
    }

    const fnMatch = trimmed.match(/(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
    if (fnMatch) {
      functionsDetected.push(fnMatch[1]);
    }
    const impMatch = trimmed.match(/from\s+['"]([^'"]+)['"]/);
    if (impMatch) {
      importsDetected.push(impMatch[1]);
    }
  }

  return {
    totalLines: lines.length,
    codeLines,
    commentLines,
    blankLines,
    functionsDetected,
    importsDetected,
    comments,
  };
}

