import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const DEFAULT_IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);

/**
 * Recursively collects TypeScript and JavaScript files under `rootDir` while skipping
 * third-party dependency and build output folders.
 */
export function collectWorkspaceSourceFiles(
  rootDir: string,
  ignoredDirs: Set<string> = DEFAULT_IGNORED_DIRS,
): Record<string, string> {
  const files: Record<string, string> = {};

  const walk = (currentDir: string) => {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) {
          walk(join(currentDir, entry.name));
        }
        continue;
      }

      if (entry.isFile() && /\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
        const fullPath = join(currentDir, entry.name);
        const relPath = relative(rootDir, fullPath).replace(/\\/g, '/');
        files[relPath] = readFileSync(fullPath, 'utf8');
      }
    }
  };

  walk(rootDir);
  return files;
}

