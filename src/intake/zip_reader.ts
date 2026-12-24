import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { safeJoinUnder } from './workspace_manager.ts';

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

export interface ZipExtractOptions {
  maxFiles?: number;
  maxTotalBytes?: number;
  maxCompressionRatio?: number;
  shouldCancel?: () => boolean;
  onProgress?: (info: { itemsDone: number; itemsTotal: number; currentPath: string }) => void;
}

export interface ZipExtractResult {
  filesExtracted: number;
  bytesExtracted: number;
  skippedEntries: number;
}

interface CentralEntry {
  filename: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  externalAttrs: number;
  isDirectory: boolean;
  isSymlink: boolean;
}

export function hasZipMagic(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  return buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
}

function findEocdOffset(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65_557);
  for (let i = buffer.length - 22; i >= minOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

function sanitizeZipPath(rawName: string): string | null {
  const normalized = rawName.replace(/\\/g, '/').trim();
  if (!normalized || normalized.includes('\0')) return null;
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null;
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..')) return null;
  const clean = posix.normalize(normalized).replace(/^\.\//, '');
  if (!clean || clean === '.' || clean.startsWith('..') || clean.startsWith('/')) return null;
  return clean;
}

function parseCentralDirectory(buffer: Buffer): CentralEntry[] {
  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP file: end-of-central-directory record not found.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries: CentralEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error('Invalid ZIP central directory header.');
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    let compressedSize = buffer.readUInt32LE(cursor + 20);
    let uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const externalAttrs = buffer.readUInt32LE(cursor + 38);
    let localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const rawNameBuf = buffer.subarray(nameStart, nameStart + nameLen);
    const isUtf8 = (flags & 0x0800) !== 0;
    const filename = rawNameBuf.toString(isUtf8 ? 'utf8' : 'latin1');

    // Simple ZIP64 extended information field parsing when 32-bit fields hold 0xffffffff.
    if (extraLen > 0 && (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff)) {
      let ex = nameStart + nameLen;
      const exEnd = Math.min(buffer.length, ex + extraLen);
      while (ex + 4 <= exEnd) {
        const headerId = buffer.readUInt16LE(ex);
        const dataSize = buffer.readUInt16LE(ex + 2);
        let p = ex + 4;
        if (headerId === 0x0001) {
          if (uncompressedSize === 0xffffffff && p + 8 <= exEnd) {
            uncompressedSize = Number(buffer.readBigUInt64LE(p));
            p += 8;
          }
          if (compressedSize === 0xffffffff && p + 8 <= exEnd) {
            compressedSize = Number(buffer.readBigUInt64LE(p));
            p += 8;
          }
          if (localHeaderOffset === 0xffffffff && p + 8 <= exEnd) {
            localHeaderOffset = Number(buffer.readBigUInt64LE(p));
          }
          break;
        }
        ex += 4 + dataSize;
      }
    }

    const unixMode = (externalAttrs >>> 16) & 0xf000;
    const isSymlink = unixMode === 0xa000;
    const isDirectory = filename.endsWith('/') || filename.endsWith('\\');

    entries.push({
      filename,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      externalAttrs,
      isDirectory,
      isSymlink,
    });

    cursor = nameStart + nameLen + extraLen + commentLen;
  }

  return entries;
}

export function extractZipBufferToDir(buffer: Buffer, destDir: string, options: ZipExtractOptions = {}): ZipExtractResult {
  if (!hasZipMagic(buffer)) {
    throw new Error('Uploaded file is not a valid ZIP archive.');
  }

  const maxFiles = options.maxFiles ?? 15_000;
  const maxTotalBytes = options.maxTotalBytes ?? 250 * 1024 * 1024;
  const maxRatio = options.maxCompressionRatio ?? 120;

  const entries = parseCentralDirectory(buffer);
  const fileEntries = entries.filter((e) => !e.isDirectory);
  if (fileEntries.length > maxFiles) {
    throw new Error(`ZIP contains ${fileEntries.length} files, exceeding the ${maxFiles} file limit.`);
  }

  mkdirSync(destDir, { recursive: true });
  let filesExtracted = 0;
  let bytesExtracted = 0;
  let skippedEntries = 0;

  for (let i = 0; i < fileEntries.length; i += 1) {
    if (options.shouldCancel?.()) {
      throw new Error('ZIP extraction cancelled by user.');
    }

    const entry = fileEntries[i];
    if (entry.isSymlink) {
      skippedEntries += 1;
      continue;
    }

    const safePath = sanitizeZipPath(entry.filename);
    if (!safePath) {
      skippedEntries += 1;
      continue;
    }

    if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > maxRatio) {
      throw new Error(`Potential ZIP bomb detected on entry "${safePath}".`);
    }
    if (bytesExtracted + entry.uncompressedSize > maxTotalBytes) {
      throw new Error(`ZIP uncompressed size exceeds the ${Math.round(maxTotalBytes / (1024 * 1024))} MB limit.`);
    }

    const lfh = entry.localHeaderOffset;
    if (lfh + 30 > buffer.length || buffer.readUInt32LE(lfh) !== LFH_SIG) {
      skippedEntries += 1;
      continue;
    }

    const nameLen = buffer.readUInt16LE(lfh + 26);
    const extraLen = buffer.readUInt16LE(lfh + 28);
    const dataStart = lfh + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`Corrupted ZIP data for entry "${safePath}".`);
    }

    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    let output: Buffer;
    if (entry.method === 0) {
      output = compressedSlice;
    } else if (entry.method === 8) {
      output = inflateRawSync(compressedSlice, { maxOutputLength: maxTotalBytes - bytesExtracted + 1024 });
    } else {
      skippedEntries += 1;
      continue;
    }

    bytesExtracted += output.length;
    if (bytesExtracted > maxTotalBytes) {
      throw new Error(`ZIP uncompressed size exceeds the ${Math.round(maxTotalBytes / (1024 * 1024))} MB limit.`);
    }

    const targetPath = safeJoinUnder(destDir, safePath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, output);
    filesExtracted += 1;

    if (options.onProgress && (i === fileEntries.length - 1 || i % 20 === 0)) {
      options.onProgress({ itemsDone: i + 1, itemsTotal: fileEntries.length, currentPath: safePath });
    }
  }

  return { filesExtracted, bytesExtracted, skippedEntries };
}

