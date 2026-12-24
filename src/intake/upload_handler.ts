import type { IncomingMessage } from 'node:http';
import { hasZipMagic } from './zip_reader.ts';

export interface ParsedMultipartUpload {
  fields: Record<string, string>;
  file: {
    fieldName: string;
    filename: string;
    contentType: string;
    data: Buffer;
  } | null;
}

function readRawRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function extractBoundary(contentType: string): string | null {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function parseDisposition(headerLine: string): { name: string; filename: string } {
  const nameMatch = /name="([^"]+)"/i.exec(headerLine);
  const fileMatch = /filename="([^"]*)"/i.exec(headerLine);
  return {
    name: nameMatch ? nameMatch[1] : '',
    filename: fileMatch ? fileMatch[1] : '',
  };
}

export async function parseZipMultipartUpload(req: IncomingMessage, maxUploadBytes = 100 * 1024 * 1024): Promise<ParsedMultipartUpload> {
  const contentType = String(req.headers['content-type'] ?? '');
  const raw = await readRawRequestBody(req, maxUploadBytes + 1024 * 1024);

  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    if (!hasZipMagic(raw)) {
      throw new Error('Expected a multipart ZIP upload or raw .zip binary payload.');
    }
    return {
      fields: {},
      file: { fieldName: 'file', filename: 'upload.zip', contentType: 'application/zip', data: raw },
    };
  }

  const boundary = extractBoundary(contentType);
  if (!boundary) {
    throw new Error('Missing multipart boundary header.');
  }

  const marker = Buffer.from(`--${boundary}`);
  const fields: Record<string, string> = {};
  let file: ParsedMultipartUpload['file'] = null;

  let pos = raw.indexOf(marker);
  while (pos !== -1) {
    pos += marker.length;
    if (raw.subarray(pos, pos + 2).toString('ascii') === '--') break;
    if (raw.subarray(pos, pos + 2).toString('ascii') === '\r\n') pos += 2;

    const headerEnd = raw.indexOf(Buffer.from('\r\n\r\n'), pos);
    if (headerEnd === -1) break;
    const headerText = raw.subarray(pos, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const nextBoundary = raw.indexOf(marker, bodyStart);
    if (nextBoundary === -1) break;

    let bodyEnd = nextBoundary;
    if (raw.subarray(bodyEnd - 2, bodyEnd).toString('ascii') === '\r\n') {
      bodyEnd -= 2;
    }
    const partData = raw.subarray(bodyStart, bodyEnd);
    const dispLine = headerText.split('\r\n').find((l) => l.toLowerCase().startsWith('content-disposition:')) ?? '';
    const ctLine = headerText.split('\r\n').find((l) => l.toLowerCase().startsWith('content-type:')) ?? '';
    const { name, filename } = parseDisposition(dispLine);

    if (filename) {
      if (!hasZipMagic(partData)) {
        throw new Error('Uploaded file does not have a valid ZIP signature.');
      }
      file = {
        fieldName: name || 'file',
        filename: filename.replace(/[/\\]/g, '_'),
        contentType: ctLine.split(':')[1]?.trim() || 'application/zip',
        data: Buffer.from(partData),
      };
    } else if (name) {
      fields[name] = partData.toString('utf8').trim();
    }

    pos = nextBoundary;
  }

  return { fields, file };
}

