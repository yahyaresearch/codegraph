import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const DEFAULT_IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);

export interface ScanProgressInfo {
  stage: 'discovering' | 'reading';
  itemsDone: number;
  itemsTotal: number;
  currentPath: string;
}

export interface CollectWorkspaceOptions {
  ignoredDirs?: Set<string>;
  onProgress?: (info: ScanProgressInfo) => void;
  shouldCancel?: () => boolean;
}

/**
 * Recursively collects TypeScript and JavaScript files under `rootDir` while skipping
 * third-party dependency and build output folders, preventing symlink escapes outside `rootDir`.
 */
export function collectWorkspaceSourceFiles(
  rootDir: string,
  ignoredDirsOrOpts: Set<string> | CollectWorkspaceOptions = DEFAULT_IGNORED_DIRS,
): Record<string, string> {
  const opts: CollectWorkspaceOptions =
    ignoredDirsOrOpts instanceof Set ? { ignoredDirs: ignoredDirsOrOpts } : ignoredDirsOrOpts;
  const ignoredDirs = opts.ignoredDirs ?? DEFAULT_IGNORED_DIRS;
  const files: Record<string, string> = {};
  const discoveredPaths: string[] = [];
  const realRoot = realpathSync(resolve(rootDir));
  const rootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;

  const isInsideRoot = (candidate: string): boolean => {
    try {
      const realCandidate = realpathSync(candidate);
      return realCandidate === realRoot || realCandidate.startsWith(rootPrefix);
    } catch {
      return false;
    }
  };

  const walk = (currentDir: string) => {
    if (opts.shouldCancel?.()) return;
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (opts.shouldCancel?.()) return;
      const fullPath = join(currentDir, entry.name);
      if (entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name) && isInsideRoot(fullPath)) {
          walk(fullPath);
        }
        continue;
      }

      if (entry.isFile() && /\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) && isInsideRoot(fullPath)) {
        discoveredPaths.push(fullPath);
        if (opts.onProgress && discoveredPaths.length % 10 === 0) {
          opts.onProgress({
            stage: 'discovering',
            itemsDone: discoveredPaths.length,
            itemsTotal: 0,
            currentPath: relative(realRoot, fullPath).replace(/\\/g, '/'),
          });
        }
      }
    }
  };

  walk(realRoot);

  const total = discoveredPaths.length;
  for (let i = 0; i < total; i += 1) {
    if (opts.shouldCancel?.()) {
      throw new Error('Scan cancelled by user.');
    }
    const fullPath = discoveredPaths[i];
    const relPath = relative(realRoot, fullPath).replace(/\\/g, '/');
    files[relPath] = readFileSync(fullPath, 'utf8');
    if (opts.onProgress && (i === total - 1 || i % 5 === 0)) {
      opts.onProgress({
        stage: 'reading',
        itemsDone: i + 1,
        itemsTotal: total,
        currentPath: relPath,
      });
    }
  }

  return files;
}

