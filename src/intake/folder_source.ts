import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';

export interface ResolvedFolderSource {
  resolvedPath: string;
  displayName: string;
}

export function resolveAllowedFolderSource(rawPath: string, allowedRoots: string[] = []): ResolvedFolderSource {
  const input = String(rawPath ?? '').trim();
  if (!input) {
    throw new Error('Folder path is required.');
  }
  if (input.includes('\0')) {
    throw new Error('Folder path contains invalid characters.');
  }

  const candidate = resolve(input);
  if (!existsSync(candidate)) {
    throw new Error(`Folder does not exist: ${candidate}`);
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(candidate);
  } catch {
    throw new Error('Could not resolve the real path of the selected folder.');
  }

  const st = statSync(realTarget);
  if (!st.isDirectory()) {
    throw new Error('The selected path is not a directory.');
  }

  if (allowedRoots.length > 0) {
    const insideAllowed = allowedRoots.some((root) => {
      try {
        const realRoot = realpathSync(resolve(root));
        const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
        return realTarget === realRoot || realTarget.startsWith(prefix);
      } catch {
        return false;
      }
    });
    if (!insideAllowed) {
      throw new Error('Selected folder is outside the configured allowed roots in Settings.');
    }
  }

  return {
    resolvedPath: realTarget,
    displayName: basename(realTarget) || realTarget,
  };
}

