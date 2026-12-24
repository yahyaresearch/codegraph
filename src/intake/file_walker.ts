import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { IgnoreMatcher } from './ignore_rules.ts';

export interface WalkedFileEntry {
  fullPath: string;
  relPath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface WalkDirectoryOptions {
  ignore: IgnoreMatcher;
  maxFiles?: number;
  shouldCancel?: () => boolean;
  onDiscover?: (count: number, currentPath: string) => void;
}

export function walkWorkspaceFiles(rootDir: string, options: WalkDirectoryOptions): WalkedFileEntry[] {
  const maxFiles = options.maxFiles ?? 15_000;
  const realRoot = realpathSync(resolve(rootDir));
  const rootPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  const results: WalkedFileEntry[] = [];

  const isInside = (targetPath: string): boolean => {
    try {
      const realTarget = realpathSync(targetPath);
      return realTarget === realRoot || realTarget.startsWith(rootPrefix);
    } catch {
      return false;
    }
  };

  const stack: string[] = [realRoot];
  while (stack.length > 0) {
    if (options.shouldCancel?.()) {
      throw new Error('Scan cancelled by user.');
    }
    const currentDir = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (options.shouldCancel?.()) {
        throw new Error('Scan cancelled by user.');
      }
      if (entry.isSymbolicLink()) continue;

      const fullPath = join(currentDir, entry.name);
      const relPath = relative(realRoot, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (options.ignore.shouldIgnoreDir(entry.name, relPath)) continue;
        if (!isInside(fullPath)) continue;
        stack.push(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (options.ignore.shouldIgnoreFile(entry.name, relPath)) continue;
      if (!isInside(fullPath)) continue;

      let st;
      try {
        st = statSync(fullPath);
      } catch {
        continue;
      }

      results.push({
        fullPath,
        relPath,
        fileName: entry.name,
        sizeBytes: st.size,
        mtimeMs: Math.round(st.mtimeMs),
      });

      if (options.onDiscover && results.length % 25 === 0) {
        options.onDiscover(results.length, relPath);
      }
      if (results.length >= maxFiles) {
        return results;
      }
    }
  }

  return results;
}

