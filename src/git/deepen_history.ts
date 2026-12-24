import type { DatabaseSync } from 'node:sqlite';
import { parseGitProgressLine } from '../intake/git_clone.ts';
import type { JobContext } from '../jobs/job_runner.ts';
import { hasGitDirectory, isShallowRepository, streamGitLines } from './git_runner.ts';
import { collectGitHistory, type CollectGitHistoryResult } from './history_collector.ts';

export interface DeepenHistoryOptions {
  db: DatabaseSync;
  scanId: string;
  repoDir: string;
  allowedRoot?: string;
  mode: 'full' | 'deepen';
  deepenBy?: number;
  timeoutMs?: number;
  ctx: JobContext;
}

function mapDeepenError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('could not resolve host') || lower.includes('unable to access')) {
    return 'Could not reach the remote repository. Check your network connection and try again.';
  }
  if (lower.includes('authentication failed') || lower.includes('permission denied')) {
    return 'This repository requires credentials to fetch more history. Private repositories are not supported through links.';
  }
  if (lower.includes('does not make sense') || lower.includes('not a shallow')) {
    return 'This repository already has its complete history.';
  }
  if (lower.includes('timed out')) {
    return 'Fetching history timed out. Try deepening by 500 commits instead of fetching full history.';
  }
  return message || 'Failed to fetch additional Git history.';
}

export async function deepenAndRecollectHistory(options: DeepenHistoryOptions): Promise<CollectGitHistoryResult> {
  const { db, scanId, repoDir, allowedRoot, mode, ctx } = options;
  if (!hasGitDirectory(repoDir)) {
    throw new Error('This scan does not have a local Git repository folder.');
  }

  const shallow = await isShallowRepository(repoDir, allowedRoot);
  if (shallow) {
    const fetchArgs = mode === 'full'
      ? ['fetch', '--progress', '--unshallow', '--tags']
      : ['fetch', '--progress', `--deepen=${Math.max(50, Math.min(5000, options.deepenBy ?? 500))}`];

    ctx.updateProgress({
      stage: 'downloading',
      percent: 5,
      message: mode === 'full' ? 'Fetching full repository history...' : `Fetching ${options.deepenBy ?? 500} older commits...`,
    });

    try {
      await streamGitLines(fetchArgs, {
        cwd: repoDir,
        allowedRoot,
        timeoutMs: options.timeoutMs ?? 180_000,
        onLine: () => {
          // Progress comes via stderr.
        },
        onStderrLine: (line) => {
          const parsed = parseGitProgressLine(line);
          if (parsed) {
            ctx.updateProgress({
              stage: parsed.stage,
              percent: Math.min(55, Math.round(parsed.percent * 0.5) + 5),
              message: parsed.message,
            });
          }
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(mapDeepenError(msg));
    }
  } else {
    ctx.updateProgress({ stage: 'reading', percent: 40, message: 'Repository already has full history. Re-analyzing commits...' });
  }

  const result = await collectGitHistory({
    db,
    scanId,
    repoDir,
    allowedRoot,
    onProgress: (pct, message) => {
      ctx.updateProgress({ stage: 'history', percent: Math.round(55 + pct * 0.45), message });
    },
  });

  return result;
}

