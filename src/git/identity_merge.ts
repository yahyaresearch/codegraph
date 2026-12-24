import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface MailmapEntry {
  canonicalName: string;
  canonicalEmail: string;
  matchName: string | null;
  matchEmail: string;
}

export interface MergedIdentity {
  authorKey: string;
  displayName: string;
  primaryEmail: string;
  emails: string[];
  names: string[];
  isBot: boolean;
}

export interface RawAuthorRef {
  name: string;
  email: string;
}

const NOREPLY_RE = /^(?:\d+\+)?([a-z0-9._-]+)@users\.noreply\.(?:github\.com|gitlab\.com)$/i;
const BOT_NAME_RE = /(\[bot\]$|\bbot\b|dependabot|renovate|greenkeeper|snyk-bot|codecov|github-actions|gitlab-ci|semantic-release|mergify|pre-commit-ci|release-please)/i;
const BOT_EMAIL_RE = /(noreply@github\.com|github-actions@|dependabot|renovate|bot@|snyk\.io|codecov\.io|jenkins@|ci@)/i;

function normalizeWhitespace(name: string): string {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase().replace(/^<|>$/g, '');
}

export function normalizeNameKey(name: string): string {
  return normalizeWhitespace(name)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim();
}

export function extractNoreplyHandle(email: string): string | null {
  const clean = normalizeEmail(email);
  const match = NOREPLY_RE.exec(clean);
  return match ? match[1].toLowerCase() : null;
}

export function detectBotIdentity(name: string, email: string): boolean {
  const n = normalizeWhitespace(name);
  const e = normalizeEmail(email);
  if (n.endsWith('[bot]')) return true;
  if (BOT_NAME_RE.test(n) && (e.includes('bot') || e.includes('noreply') || e.includes('actions') || n.endsWith('[bot]'))) {
    return true;
  }
  if (/^(dependabot|renovate|github-actions|mergify|semantic-release|snyk-bot|greenkeeper)(\[bot\])?$/i.test(n)) {
    return true;
  }
  if (BOT_EMAIL_RE.test(e)) return true;
  return false;
}

export function parseMailmap(content: string): MailmapEntry[] {
  const entries: MailmapEntry[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Supported .mailmap forms:
    // Proper Name <proper@email> <commit@email>
    // Proper Name <proper@email> Commit Name <commit@email>
    // <proper@email> <commit@email>
    // Proper Name <commit@email>
    const twoEmails = /^(.*?)\s*<([^>]+)>\s*(.*?)\s*<([^>]+)>$/.exec(line);
    if (twoEmails) {
      const canonicalName = normalizeWhitespace(twoEmails[1]);
      const canonicalEmail = normalizeEmail(twoEmails[2]);
      const matchName = normalizeWhitespace(twoEmails[3]) || null;
      const matchEmail = normalizeEmail(twoEmails[4]);
      entries.push({ canonicalName, canonicalEmail, matchName, matchEmail });
      continue;
    }

    const oneEmail = /^([^<>]+)\s*<([^>]+)>$/.exec(line);
    if (oneEmail) {
      const canonicalName = normalizeWhitespace(oneEmail[1]);
      const email = normalizeEmail(oneEmail[2]);
      entries.push({ canonicalName, canonicalEmail: email, matchName: null, matchEmail: email });
    }
  }
  return entries;
}

export function loadRepoMailmap(repoDir: string): MailmapEntry[] {
  const path = join(repoDir, '.mailmap');
  if (!existsSync(path)) return [];
  try {
    return parseMailmap(readFileSync(path, 'utf8').slice(0, 256 * 1024));
  } catch {
    return [];
  }
}

export function applyMailmap(raw: RawAuthorRef, mailmap: MailmapEntry[]): RawAuthorRef {
  const name = normalizeWhitespace(raw.name);
  const email = normalizeEmail(raw.email);
  const nameLower = name.toLowerCase();

  for (const entry of mailmap) {
    if (entry.matchEmail !== email) continue;
    if (entry.matchName && entry.matchName.toLowerCase() !== nameLower) continue;
    return {
      name: entry.canonicalName || name,
      email: entry.canonicalEmail || email,
    };
  }
  return { name, email };
}

function stableAuthorKey(seed: string): string {
  return `a_${createHash('sha256').update(seed.toLowerCase()).digest('hex').slice(0, 12)}`;
}

function pickBestDisplayName(nameCounts: Map<string, number>, fallbackEmail: string): string {
  let best = '';
  let bestScore = -1;
  for (const [name, count] of nameCounts.entries()) {
    const hasSpaceBonus = name.includes(' ') ? 1.5 : 1;
    const score = count * hasSpaceBonus + Math.min(name.length, 24) * 0.01;
    if (score > bestScore) {
      best = name;
      bestScore = score;
    }
  }
  if (best) return best;
  const local = fallbackEmail.split('@')[0];
  return local || 'Unknown';
}

class IdentityUnionFind {
  private readonly parent = new Map<string, string>();

  find(key: string): string {
    if (!this.parent.has(key)) this.parent.set(key, key);
    let root = key;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!;
    }
    let cur = key;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

export class AuthorIdentityResolver {
  private readonly mailmap: MailmapEntry[];
  private readonly uf = new IdentityUnionFind();
  private readonly emailToToken = new Map<string, string>();
  private readonly nameToToken = new Map<string, string>();
  private readonly handleToToken = new Map<string, string>();
  private readonly tokenEmails = new Map<string, Set<string>>();
  private readonly tokenNames = new Map<string, Map<string, number>>();
  private readonly rawToToken = new Map<string, string>();

  constructor(mailmap: MailmapEntry[] = []) {
    this.mailmap = mailmap;
  }

  observe(raw: RawAuthorRef): string {
    const mapped = applyMailmap(raw, this.mailmap);
    const name = mapped.name || 'Unknown';
    const email = mapped.email || '';
    const rawKey = `${name}\x1f${email}`;
    const cached = this.rawToToken.get(rawKey);
    if (cached) {
      const nameMap = this.tokenNames.get(cached)!;
      nameMap.set(name, (nameMap.get(name) ?? 0) + 1);
      return cached;
    }

    const token = email ? `e:${email}` : `n:${normalizeNameKey(name) || 'unknown'}`;
    this.uf.find(token);

    if (email) {
      const existingEmailToken = this.emailToToken.get(email);
      if (existingEmailToken) this.uf.union(token, existingEmailToken);
      else this.emailToToken.set(email, token);

      const handle = extractNoreplyHandle(email);
      if (handle) {
        const existingHandle = this.handleToToken.get(handle);
        if (existingHandle) this.uf.union(token, existingHandle);
        else this.handleToToken.set(handle, token);
      }
    }

    const nameKey = normalizeNameKey(name);
    if (nameKey && nameKey.includes(' ') && nameKey.length >= 6) {
      const existingNameToken = this.nameToToken.get(nameKey);
      if (existingNameToken) this.uf.union(token, existingNameToken);
      else this.nameToToken.set(nameKey, token);
    }

    if (!this.tokenEmails.has(token)) this.tokenEmails.set(token, new Set());
    if (email) this.tokenEmails.get(token)!.add(email);
    if (!this.tokenNames.has(token)) this.tokenNames.set(token, new Map());
    const nameMap = this.tokenNames.get(token)!;
    nameMap.set(name, (nameMap.get(name) ?? 0) + 1);

    this.rawToToken.set(rawKey, token);
    return token;
  }

  resolveAll(): {
    identities: Map<string, MergedIdentity>;
    rawToAuthorKey: (raw: RawAuthorRef) => string;
  } {
    const groups = new Map<string, { emails: Set<string>; names: Map<string, number> }>();

    for (const token of this.tokenNames.keys()) {
      const root = this.uf.find(token);
      if (!groups.has(root)) groups.set(root, { emails: new Set(), names: new Map() });
      const g = groups.get(root)!;
      for (const e of this.tokenEmails.get(token) ?? []) g.emails.add(e);
      for (const [n, c] of this.tokenNames.get(token)?.entries() ?? []) {
        g.names.set(n, (g.names.get(n) ?? 0) + c);
      }
    }

    const rootToKey = new Map<string, string>();
    const identities = new Map<string, MergedIdentity>();

    for (const [root, g] of groups.entries()) {
      const sortedEmails = [...g.emails].sort((a, b) => a.localeCompare(b));
      const primaryEmail = sortedEmails[0] ?? '';
      const displayName = pickBestDisplayName(g.names, primaryEmail);
      const authorKey = stableAuthorKey(primaryEmail || displayName);
      const isBot = sortedEmails.some((e) => detectBotIdentity(displayName, e)) || detectBotIdentity(displayName, primaryEmail);

      rootToKey.set(root, authorKey);
      identities.set(authorKey, {
        authorKey,
        displayName,
        primaryEmail,
        emails: sortedEmails,
        names: [...g.names.keys()],
        isBot,
      });
    }

    const rawToAuthorKey = (raw: RawAuthorRef): string => {
      const mapped = applyMailmap(raw, this.mailmap);
      const name = mapped.name || 'Unknown';
      const email = mapped.email || '';
      const token = this.rawToToken.get(`${name}\x1f${email}`) ?? (email ? `e:${email}` : `n:${normalizeNameKey(name) || 'unknown'}`);
      const root = this.uf.find(token);
      return rootToKey.get(root) ?? stableAuthorKey(email || name);
    };

    return { identities, rawToAuthorKey };
  }
}

export function buildMergedAuthorDirectory(
  rawAuthors: RawAuthorRef[],
  repoDir?: string,
): { identities: Map<string, MergedIdentity>; rawToAuthorKey: (raw: RawAuthorRef) => string } {
  const mailmap = repoDir ? loadRepoMailmap(repoDir) : [];
  const resolver = new AuthorIdentityResolver(mailmap);
  for (const a of rawAuthors) resolver.observe(a);
  return resolver.resolveAll();
}

