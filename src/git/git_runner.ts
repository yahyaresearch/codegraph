import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export type GitErrorCode =
  | 'GIT_MISSING'
  | 'NOT_A_REPO'
  | 'SHALLOW_REQUIRED'
  | 'CORRUPT_REPO'
  | 'TIMEOUT'
  | 'OUTPUT_TOO_LARGE'
  | 'INVALID_CWD'
  | 'UNSAFE_ARG'
  | 'COMMAND_FAILED';

export class GitRunnerError extends Error {
  public readonly code: GitErrorCode;
  public readonly exitCode: number | null;
  public readonly stderrSnippet: string;

  constructor(code: GitErrorCode, message: string, exitCode: number | null = null, stderrSnippet = '') {
    super(message);
    this.name = 'GitRunnerError';
    this.code = code;
    this.exitCode = exitCode;
    this.stderrSnippet = stderrSnippet;
  }
}

export interface GitRunOptions {
  cwd: string;
  allowedRoot?: string;
  timeoutMs?: number;
  maxBytes?: number;
  gitBinary?: string;
  signal?: AbortSignal;
}

export interface GitRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  truncated: boolean;
}

export interface GitStreamOptions extends GitRunOptions {
  onLine: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

export interface GitVersionInfo {
  available: boolean;
  raw: string;
  major: number;
  minor: number;
  patch: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_BYTES = 24 * 1024 * 1024;
const NULL_BYTE_RE = /\0/;

function buildSafeEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    LC_ALL: 'C',
    GIT_PAGER: 'cat',
  };
}

function assertSafeCwd(cwd: string, allowedRoot?: string): string {
  if (!cwd || !existsSync(cwd)) {
    throw new GitRunnerError('INVALID_CWD', 'Repository directory does not exist.');
  }
  const realCwd = realpathSync(cwd);
  if (!allowedRoot) return realCwd;
  const realRoot = existsSync(allowedRoot) ? realpathSync(allowedRoot) : resolve(allowedRoot);
  if (realCwd !== realRoot && !realCwd.startsWith(`${realRoot}${sep}`)) {
    throw new GitRunnerError('INVALID_CWD', 'Git command working directory is outside the allowed workspace.');
  }
  return realCwd;
}

function assertSafeArgs(args: string[]): void {
  for (const arg of args) {
    if (typeof arg !== 'string' || NULL_BYTE_RE.test(arg)) {
      throw new GitRunnerError('UNSAFE_ARG', 'Invalid argument passed to git command.');
    }
  }
}

export function classifyGitFailure(stderr: string, exitCode: number | null): GitRunnerError {
  const clean = stderr.trim().slice(0, 600);
  const lower = clean.toLowerCase();
  if (lower.includes('not a git repository')) {
    return new GitRunnerError('NOT_A_REPO', 'This folder is not a Git repository.', exitCode, clean);
  }
  if (lower.includes('shallow') && (lower.includes('not supported') || lower.includes('unable'))) {
    return new GitRunnerError('SHALLOW_REQUIRED', 'Full Git history is required for this operation.', exitCode, clean);
  }
  if (lower.includes('corrupt') || lower.includes('bad object') || lower.includes('broken link')) {
    return new GitRunnerError('CORRUPT_REPO', 'Git repository history appears corrupt or incomplete.', exitCode, clean);
  }
  return new GitRunnerError('COMMAND_FAILED', clean || `Git command failed (exit ${exitCode ?? 'unknown'}).`, exitCode, clean);
}

export function hasGitDirectory(repoDir: string): boolean {
  if (!repoDir) return false;
  return existsSync(resolve(repoDir, '.git'));
}

export async function detectGitVersion(gitBinary = 'git'): Promise<GitVersionInfo> {
  return new Promise((resolvePromise) => {
    let stdout = '';
    const child = spawn(gitBinary, ['--version'], { env: buildSafeEnv(), windowsHide: true });
    const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.on('error', () => {
      clearTimeout(timer);
      resolvePromise({ available: false, raw: '', major: 0, minor: 0, patch: 0 });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const raw = stdout.trim();
      const match = /git version\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(raw);
      resolvePromise({
        available: code === 0 && Boolean(match),
        raw,
        major: match ? Number(match[1]) : 0,
        minor: match ? Number(match[2]) : 0,
        patch: match && match[3] ? Number(match[3]) : 0,
      });
    });
  });
}

export async function runGit(args: string[], options: GitRunOptions): Promise<GitRunResult> {
  assertSafeArgs(args);
  const cwd = assertSafeCwd(options.cwd, options.allowedRoot);
  const gitBinary = options.gitBinary ?? 'git';
  const timeoutMs = Math.max(2_000, Math.min(600_000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const maxBytes = Math.max(64 * 1024, options.maxBytes ?? DEFAULT_MAX_BYTES);

  const safePrefix = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never', '-c', 'core.quotepath=false'];

  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let totalBytes = 0;
    let truncated = false;
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];

    const child = spawn(gitBinary, [...safePrefix, ...args], {
      cwd,
      env: buildSafeEnv(),
      windowsHide: true,
    });

    const finishErr = (err: GitRunnerError): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finishErr(new GitRunnerError('TIMEOUT', `Git command timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    const onAbort = (): void => {
      child.kill('SIGKILL');
      finishErr(new GitRunnerError('COMMAND_FAILED', 'Git command cancelled.'));
    };
    if (options.signal) {
      if (options.signal.aborted) return onAbort();
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= maxBytes) {
        outChunks.push(chunk);
      } else if (!truncated) {
        truncated = true;
        child.kill('SIGTERM');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (errChunks.reduce((s, c) => s + c.length, 0) < 64 * 1024) {
        errChunks.push(chunk);
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      if (err.code === 'ENOENT') {
        finishErr(new GitRunnerError('GIT_MISSING', 'Git is not installed or not on PATH. Install Git or upload a .zip archive.'));
      } else {
        finishErr(new GitRunnerError('COMMAND_FAILED', err.message));
      }
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      if (settled) return;
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = Buffer.concat(errChunks).toString('utf8');
      if (truncated) {
        settled = true;
        resolvePromise({ stdout, stderr, exitCode: code ?? 0, truncated: true });
        return;
      }
      if (code !== 0) {
        settled = true;
        reject(classifyGitFailure(stderr, code));
        return;
      }
      settled = true;
      resolvePromise({ stdout, stderr, exitCode: 0, truncated: false });
    });
  });
}

export async function streamGitLines(args: string[], options: GitStreamOptions): Promise<{ exitCode: number; linesRead: number; truncated: boolean }> {
  assertSafeArgs(args);
  const cwd = assertSafeCwd(options.cwd, options.allowedRoot);
  const gitBinary = options.gitBinary ?? 'git';
  const timeoutMs = Math.max(5_000, Math.min(600_000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const maxBytes = Math.max(128 * 1024, options.maxBytes ?? 64 * 1024 * 1024);
  const safePrefix = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never', '-c', 'core.quotepath=false'];

  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let totalBytes = 0;
    let truncated = false;
    let linesRead = 0;
    let pending = '';
    let errBuf = '';
    const errChunks: string[] = [];

    const child = spawn(gitBinary, [...safePrefix, ...args], {
      cwd,
      env: buildSafeEnv(),
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new GitRunnerError('TIMEOUT', `Git stream timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      reject(new GitRunnerError('COMMAND_FAILED', 'Git stream cancelled.'));
    };
    if (options.signal) {
      if (options.signal.aborted) return onAbort();
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        truncated = true;
        child.kill('SIGTERM');
        return;
      }
      pending += chunk.toString('utf8');
      const parts = pending.split(/\r?\n/);
      pending = parts.pop() ?? '';
      for (const line of parts) {
        linesRead += 1;
        options.onLine(line);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf8');
      if (errChunks.length < 40) errChunks.push(txt);
      if (!options.onStderrLine) return;
      errBuf += txt;
      const parts = errBuf.split(/\r|\n/);
      errBuf = parts.pop() ?? '';
      for (const line of parts) {
        if (line.trim()) options.onStderrLine(line.trim());
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      if (err.code === 'ENOENT') {
        reject(new GitRunnerError('GIT_MISSING', 'Git is not installed or not on PATH.'));
      } else {
        reject(new GitRunnerError('COMMAND_FAILED', err.message));
      }
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
      if (settled) return;
      if (pending.length > 0 && !truncated) {
        linesRead += 1;
        options.onLine(pending);
      }
      if (errBuf.trim() && options.onStderrLine) options.onStderrLine(errBuf.trim());
      if (truncated) {
        settled = true;
        resolvePromise({ exitCode: code ?? 0, linesRead, truncated: true });
        return;
      }
      if (code !== 0) {
        settled = true;
        reject(classifyGitFailure(errChunks.join(''), code));
        return;
      }
      settled = true;
      resolvePromise({ exitCode: 0, linesRead, truncated: false });
    });
  });
}

export async function isShallowRepository(cwd: string, allowedRoot?: string): Promise<boolean> {
  try {
    const res = await runGit(['rev-parse', '--is-shallow-repository'], { cwd, allowedRoot, timeoutMs: 10_000 });
    return res.stdout.trim() === 'true';
  } catch {
    return false;
  }
}

export async function getHeadSha(cwd: string, allowedRoot?: string): Promise<string> {
  try {
    const res = await runGit(['rev-parse', 'HEAD'], { cwd, allowedRoot, timeoutMs: 10_000 });
    return res.stdout.trim();
  } catch {
    return '';
  }
}

export async function countCommits(cwd: string, allowedRoot?: string, rev = 'HEAD'): Promise<number> {
  try {
    const res = await runGit(['rev-list', '--count', rev], { cwd, allowedRoot, timeoutMs: 30_000 });
    const parsed = Number.parseInt(res.stdout.trim(), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export async function getDefaultBranchName(cwd: string, allowedRoot?: string): Promise<string> {
  try {
    const sym = await runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd, allowedRoot, timeoutMs: 10_000 });
    const ref = sym.stdout.trim().replace(/^origin\//, '');
    if (ref) return ref;
  } catch {
    // Fall through to local HEAD.
  }
  try {
    const cur = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, allowedRoot, timeoutMs: 10_000 });
    const name = cur.stdout.trim();
    if (name && name !== 'HEAD') return name;
  } catch {
    // Empty or detached repo.
  }
  return 'main';
}

