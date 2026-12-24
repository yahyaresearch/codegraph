import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { computeDirectorySizeBytes } from './workspace_manager.ts';

export type CloneDepthOption = 'latest' | '100' | 'full';

export interface GitCloneProgress {
  stage: 'downloading' | 'resolving';
  percent: number;
  message: string;
}

export interface GitCloneOptions {
  url: string;
  destDir: string;
  branch?: string;
  depth?: CloneDepthOption;
  timeoutMs?: number;
  maxSizeBytes?: number;
  gitBinary?: string;
  shouldCancel?: () => boolean;
  onProgress?: (progress: GitCloneProgress) => void;
}

export interface ValidatedGitUrl {
  url: string;
  host: string;
  displayName: string;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f\s]/;
const SSH_GIT_RE = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9._\-/]+?)(?:\.git)?$/;
const SAFE_BRANCH_RE = /^[A-Za-z0-9._\-/]{1,120}$/;

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  return false;
}

export function validateGitUrl(rawUrl: string): ValidatedGitUrl {
  const url = String(rawUrl || '').trim();
  if (!url) throw new Error('Repository URL is required.');
  if (url.length > 400) throw new Error('Repository URL is too long.');
  if (CONTROL_CHAR_RE.test(url)) throw new Error('Repository URL cannot contain spaces or control characters.');
  if (url.startsWith('-')) throw new Error('Repository URL cannot start with a hyphen.');

  const lower = url.toLowerCase();
  if (lower.startsWith('file://') || lower.startsWith('ext::') || lower.startsWith('ftp://') || lower.startsWith('ssh://')) {
    throw new Error('Only https://, http://, or git@host:owner/repo URLs are allowed.');
  }

  const sshMatch = SSH_GIT_RE.exec(url);
  if (sshMatch) {
    const host = sshMatch[1];
    if (isPrivateOrLocalHost(host)) {
      throw new Error('Cloning from localhost or private network addresses is blocked.');
    }
    const repoPath = sshMatch[2];
    if (repoPath.includes('..')) throw new Error('Invalid repository path.');
    return { url, host, displayName: repoPath.replace(/\.git$/i, '') };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Enter a valid https:// repository URL (for example https://github.com/owner/repo.git).');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only https:// and http:// repository links are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in repository URLs are not supported. Upload a .zip archive or scan a local folder instead.');
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error('Cloning from localhost or private network addresses is blocked.');
  }
  const cleanPath = parsed.pathname.replace(/^\/+/, '').replace(/\.git$/i, '');
  if (!cleanPath || cleanPath.includes('..')) {
    throw new Error('Repository URL must include an owner and repository name.');
  }
  return { url: parsed.toString(), host: parsed.hostname, displayName: cleanPath };
}

export function validateBranchName(branch?: string): string {
  const clean = String(branch ?? '').trim();
  if (!clean) return '';
  if (clean.startsWith('-') || clean.includes('..') || !SAFE_BRANCH_RE.test(clean)) {
    throw new Error('Branch name contains unsupported characters.');
  }
  return clean;
}

export function parseGitProgressLine(line: string): GitCloneProgress | null {
  const clean = line.trim();
  if (!clean) return null;

  const recv = /Receiving objects:\s*(\d+)%/i.exec(clean);
  if (recv) {
    const pct = Math.max(0, Math.min(100, Number(recv[1])));
    return { stage: 'downloading', percent: Math.round(pct * 0.8), message: clean };
  }

  const res = /Resolving deltas:\s*(\d+)%/i.exec(clean);
  if (res) {
    const pct = Math.max(0, Math.min(100, Number(res[1])));
    return { stage: 'resolving', percent: 80 + Math.round(pct * 0.2), message: clean };
  }

  const counting = /Counting objects:\s*(\d+)%/i.exec(clean);
  if (counting) {
    return { stage: 'downloading', percent: 5, message: clean };
  }
  return null;
}

export function mapGitErrorMessage(stderr: string, exitCode: number | null): string {
  const lower = stderr.toLowerCase();
  if (lower.includes('enoent') || lower.includes('not recognized')) {
    return 'Git is not installed or not found on PATH. Download the repository as a .zip file and use the Upload zip tab instead.';
  }
  if (
    lower.includes('authentication failed') ||
    lower.includes('could not read username') ||
    lower.includes('permission denied') ||
    lower.includes('terminal prompts disabled') ||
    lower.includes('access denied')
  ) {
    return 'This repository appears to be private or requires login. CodeGraph does not accept tokens; download a .zip archive or scan a local folder instead.';
  }
  if (lower.includes('repository not found') || lower.includes('not found') || lower.includes('404')) {
    return 'Repository or branch was not found. Double-check the URL and branch name.';
  }
  if (lower.includes('remote branch') && lower.includes('not found')) {
    return 'The requested branch does not exist in this repository.';
  }
  if (lower.includes('could not resolve host')) {
    return 'Could not reach the Git host. Check your internet connection or use Upload zip / Local folder offline.';
  }
  const snippet = stderr.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 260);
  return snippet || `Git clone failed with exit code ${exitCode ?? 'unknown'}.`;
}

export function buildGitCloneArgs(url: string, destDir: string, branch: string, depth: CloneDepthOption): string[] {
  const args = [
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'protocol.file.allow=never',
    '-c', 'protocol.ext.allow=never',
    'clone',
    '--progress',
    '--single-branch',
    '--no-recurse-submodules',
  ];
  if (depth === 'latest') args.push('--depth', '1');
  else if (depth === '100') args.push('--depth', '100');
  if (branch) args.push('--branch', branch);
  args.push('--', url, destDir);
  return args;
}

export async function clonePublicGitRepo(options: GitCloneOptions): Promise<{ destDir: string; sizeBytes: number; displayName: string }> {
  const validated = validateGitUrl(options.url);
  const branch = validateBranchName(options.branch);
  const depth = options.depth ?? 'latest';
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxSizeBytes = options.maxSizeBytes ?? 250 * 1024 * 1024;
  const gitBin = options.gitBinary || 'git';

  const args = buildGitCloneArgs(validated.url, options.destDir, branch, depth);

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let stderrBuf = '';

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearInterval(cancelTimer);
      try {
        if (existsSync(options.destDir)) rmSync(options.destDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors.
      }
      rejectPromise(new Error(message));
    };

    const child = spawn(gitBin, args, {
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
        SSH_ASKPASS: '',
      },
    });

    const timeoutTimer = setTimeout(() => {
      child.kill('SIGKILL');
      fail('Git clone timed out. Try "Latest commit only" or upload a .zip archive.');
    }, timeoutMs);

    const cancelTimer = setInterval(() => {
      if (options.shouldCancel?.()) {
        child.kill('SIGKILL');
        fail('Scan cancelled by user.');
      }
    }, 300);

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrBuf = (stderrBuf + text).slice(-12_000);
      for (const line of text.split(/[\r\n]+/)) {
        const progress = parseGitProgressLine(line);
        if (progress) options.onProgress?.(progress);
      }
    });

    child.on('error', (err) => {
      fail(mapGitErrorMessage(err.message, null));
    });

    child.on('close', (code) => {
      if (settled) return;
      clearTimeout(timeoutTimer);
      clearInterval(cancelTimer);

      if (code !== 0) {
        fail(mapGitErrorMessage(stderrBuf, code));
        return;
      }

      const sizeBytes = computeDirectorySizeBytes(options.destDir);
      if (sizeBytes > maxSizeBytes) {
        fail(`Repository exceeds the ${Math.round(maxSizeBytes / (1024 * 1024))} MB size limit.`);
        return;
      }

      settled = true;
      resolvePromise({ destDir: options.destDir, sizeBytes, displayName: validated.displayName });
    });
  });
}

