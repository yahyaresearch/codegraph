import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.output',
  'coverage',
  'vendor',
  'target',
  'bin',
  'obj',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.gradle',
  '.idea',
  '.vscode',
  '.DS_Store',
  'Thumbs.db',
  '*.min.js',
  '*.min.css',
  '*.map',
  '*.lock',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'Cargo.lock',
  'poetry.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
  '*.sqlite',
  '*.sqlite-wal',
  '*.sqlite-shm',
];

export interface IgnoreMatcher {
  patterns: string[];
  shouldIgnoreDir: (dirName: string, relPath: string) => boolean;
  shouldIgnoreFile: (fileName: string, relPath: string) => boolean;
}

interface CompiledRule {
  raw: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
}

function globToRegex(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
        i += glob[i + 2] === '/' ? 2 : 1;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`^${out}$`, 'i');
}

export function compileIgnorePattern(rawPattern: string): CompiledRule | null {
  let line = rawPattern.trim();
  if (!line || line.startsWith('#')) return null;

  let negated = false;
  if (line.startsWith('!')) {
    negated = true;
    line = line.slice(1).trim();
  }
  if (!line) return null;

  let dirOnly = false;
  if (line.endsWith('/')) {
    dirOnly = true;
    line = line.slice(0, -1);
  }

  let anchored = false;
  if (line.startsWith('/')) {
    anchored = true;
    line = line.slice(1);
  }
  if (line.includes('/')) {
    anchored = true;
  }

  const normalized = line.replace(/\\/g, '/');
  const fullGlob = anchored ? normalized : `**/${normalized}`;
  return { raw: rawPattern, negated, dirOnly, anchored, regex: globToRegex(fullGlob) };
}

export function parseGitignoreText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

export function loadGitignoreFile(rootDir: string): string[] {
  const path = join(rootDir, '.gitignore');
  if (!existsSync(path)) return [];
  try {
    return parseGitignoreText(readFileSync(path, 'utf8'));
  } catch {
    return [];
  }
}

export function createIgnoreMatcher(extraPatterns: string[] = [], rootDir?: string): IgnoreMatcher {
  const fromGitignore = rootDir ? loadGitignoreFile(rootDir) : [];
  const allPatterns = [...DEFAULT_IGNORE_PATTERNS, ...fromGitignore, ...extraPatterns];
  const rules: CompiledRule[] = [];

  for (const pat of allPatterns) {
    const compiled = compileIgnorePattern(pat);
    if (compiled) rules.push(compiled);
  }

  const evaluate = (name: string, relPath: string, isDir: boolean): boolean => {
    const normRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    let ignored = false;
    for (const rule of rules) {
      if (rule.dirOnly && !isDir) continue;
      const matches = rule.anchored
        ? rule.regex.test(normRel)
        : rule.regex.test(normRel) || rule.regex.test(name);
      if (matches) {
        ignored = !rule.negated;
      }
    }
    return ignored;
  };

  return {
    patterns: allPatterns,
    shouldIgnoreDir: (dirName: string, relPath: string) => evaluate(dirName, relPath, true),
    shouldIgnoreFile: (fileName: string, relPath: string) => evaluate(fileName, relPath, false),
  };
}

export function isBinaryBuffer(buffer: Buffer, sampleLength = 8192): boolean {
  const len = Math.min(buffer.length, sampleLength);
  if (len === 0) return false;

  let suspicious = 0;
  for (let i = 0; i < len; i += 1) {
    const byte = buffer[i];
    if (byte === 0) return true;
    if (byte < 7 || (byte > 14 && byte < 32)) {
      suspicious += 1;
    }
  }
  return suspicious / len > 0.12;
}

export function isWithinFileSizeCap(sizeBytes: number, maxFileBytes = 2 * 1024 * 1024): boolean {
  return Number.isFinite(sizeBytes) && sizeBytes >= 0 && sizeBytes <= maxFileBytes;
}

