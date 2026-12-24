import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { safeJoinUnder } from './workspace_manager.ts';

export interface PastedFileInput {
  filename: string;
  content: string;
}

const MAX_PASTE_FILES = 30;
const MAX_TOTAL_PASTE_BYTES = 5 * 1024 * 1024;

export function sanitizePastedFilename(raw: string, fallbackIndex = 1): string {
  const clean = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[^A-Za-z0-9._-]/g, '_'))
    .join('/');

  return clean || `snippet_${fallbackIndex}.ts`;
}

export function writePastedFilesToWorkspace(
  destDir: string,
  files: PastedFileInput[],
): { writtenFiles: string[]; totalBytes: number } {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('Provide at least one pasted file with code content.');
  }
  if (files.length > MAX_PASTE_FILES) {
    throw new Error(`Paste intake supports up to ${MAX_PASTE_FILES} files at a time.`);
  }

  mkdirSync(destDir, { recursive: true });
  const writtenFiles: string[] = [];
  let totalBytes = 0;

  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const content = typeof f?.content === 'string' ? f.content : '';
    const bytes = Buffer.byteLength(content, 'utf8');
    totalBytes += bytes;
    if (totalBytes > MAX_TOTAL_PASTE_BYTES) {
      throw new Error('Total pasted code exceeds the 5 MB limit.');
    }

    const rel = sanitizePastedFilename(f?.filename, i + 1);
    const fullPath = safeJoinUnder(destDir, rel);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
    writtenFiles.push(rel);
  }

  return { writtenFiles, totalBytes };
}

