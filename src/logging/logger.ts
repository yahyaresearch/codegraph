import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  msg: string;
  requestId?: string;
  userId?: string;
  method?: string;
  path?: string;
  status?: number;
  latencyMs?: number;
  meta?: Record<string, unknown>;
}

export interface LoggerOptions {
  level?: LogLevel;
  logFilePath?: string | null;
  maxFileBytes?: number;
  stdout?: boolean;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'token',
  'tokenhash',
  'token_hash',
  'secret',
  'authorization',
  'cookie',
  'set-cookie',
  'passphrase',
  'resetcode',
  'code',
  'content',
  'filecontent',
  'source',
]);

function sanitizeMeta(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth-limit]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 500 ? `${value.slice(0, 500)}...[truncated]` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeMeta(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[redacted]';
    } else {
      out[k] = sanitizeMeta(v, depth + 1);
    }
  }
  return out;
}

function parseLevel(raw: string | undefined): LogLevel {
  const clean = (raw ?? 'info').toLowerCase();
  if (clean === 'debug' || clean === 'info' || clean === 'warn' || clean === 'error') {
    return clean;
  }
  return 'info';
}

export class StructuredLogger {
  private readonly minRank: number;
  private readonly logFilePath: string | null;
  private readonly maxFileBytes: number;
  private readonly stdout: boolean;

  constructor(options: LoggerOptions = {}) {
    this.minRank = LEVEL_RANK[options.level ?? parseLevel(process.env.CODEGRAPH_LOG_LEVEL)];
    this.logFilePath = options.logFilePath ?? process.env.CODEGRAPH_LOG_FILE ?? null;
    this.maxFileBytes = Math.max(64 * 1024, options.maxFileBytes ?? 5 * 1024 * 1024);
    this.stdout = options.stdout ?? process.env.NODE_ENV !== 'test';

    if (this.logFilePath) {
      const dir = dirname(this.logFilePath);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    }
  }

  public log(level: LogLevel, msg: string, fields: Omit<LogEntry, 'ts' | 'level' | 'msg'> = {}): void {
    if (LEVEL_RANK[level] < this.minRank) return;

    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level,
      msg,
      ...(fields.requestId ? { requestId: fields.requestId } : {}),
      ...(fields.userId ? { userId: fields.userId } : {}),
      ...(fields.method ? { method: fields.method } : {}),
      ...(fields.path ? { path: fields.path } : {}),
      ...(typeof fields.status === 'number' ? { status: fields.status } : {}),
      ...(typeof fields.latencyMs === 'number' ? { latencyMs: Number(fields.latencyMs.toFixed(2)) } : {}),
      ...(fields.meta ? { meta: sanitizeMeta(fields.meta) as Record<string, unknown> } : {}),
    };

    const line = `${JSON.stringify(entry)}\n`;
    if (this.stdout) {
      if (level === 'error' || level === 'warn') process.stderr.write(line);
      else process.stdout.write(line);
    }
    this.writeToFile(line);
  }

  public debug(msg: string, fields?: Omit<LogEntry, 'ts' | 'level' | 'msg'>): void {
    this.log('debug', msg, fields);
  }

  public info(msg: string, fields?: Omit<LogEntry, 'ts' | 'level' | 'msg'>): void {
    this.log('info', msg, fields);
  }

  public warn(msg: string, fields?: Omit<LogEntry, 'ts' | 'level' | 'msg'>): void {
    this.log('warn', msg, fields);
  }

  public error(msg: string, fields?: Omit<LogEntry, 'ts' | 'level' | 'msg'>): void {
    this.log('error', msg, fields);
  }

  public logHttpRequest(params: {
    requestId: string;
    userId?: string;
    method: string;
    path: string;
    status: number;
    latencyMs: number;
  }): void {
    const level: LogLevel = params.status >= 500 ? 'error' : params.status >= 400 ? 'warn' : 'info';
    this.log(level, 'http_request', params);
  }

  private writeToFile(line: string): void {
    if (!this.logFilePath) return;
    try {
      this.rotateIfNeeded();
      appendFileSync(this.logFilePath, line, 'utf8');
    } catch {
      // Never crash request handling if disk logging fails.
    }
  }

  private rotateIfNeeded(): void {
    if (!this.logFilePath || !existsSync(this.logFilePath)) return;
    const stats = statSync(this.logFilePath);
    if (stats.size < this.maxFileBytes) return;
    const rotatedPath = `${this.logFilePath}.1`;
    renameSync(this.logFilePath, rotatedPath);
  }
}

export function createLogger(options?: LoggerOptions): StructuredLogger {
  return new StructuredLogger(options);
}

