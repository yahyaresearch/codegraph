export type PinKind = 'pinned' | 'range' | 'wildcard' | 'git' | 'url' | 'local';

export interface ParsedDependency {
  manifest: string;
  ecosystem: string;
  name: string;
  versionSpec: string;
  dev: boolean;
  pinned: boolean;
  pinKind: PinKind;
  licenseHint: string;
  flags: string[];
}

export interface ManifestAnalysisResult {
  dependencies: ParsedDependency[];
  warnings: string[];
  hasLockfile: boolean;
  duplicates: string[];
}

function classifyVersionSpec(spec: string): { pinKind: PinKind; pinned: boolean; flags: string[] } {
  const s = spec.trim();
  const flags: string[] = [];
  if (!s || s === '*' || s === 'latest' || s === 'x') {
    flags.push('wildcard_version');
    return { pinKind: 'wildcard', pinned: false, flags };
  }
  if (/^(git\+|git:\/\/|github:|gitlab:|bitbucket:)/i.test(s) || s.endsWith('.git')) {
    flags.push('git_dependency');
    return { pinKind: 'git', pinned: false, flags };
  }
  if (/^https?:\/\//i.test(s)) {
    flags.push('url_dependency');
    return { pinKind: 'url', pinned: false, flags };
  }
  if (/^(file:|link:|path:|\.\.?\/)/i.test(s)) {
    return { pinKind: 'local', pinned: false, flags };
  }
  if (/^[=~^<>]|>=|<=|\|\||\s-\s|\*/.test(s)) {
    return { pinKind: 'range', pinned: false, flags };
  }
  return { pinKind: 'pinned', pinned: true, flags };
}

function parsePackageJson(manifestPath: string, content: string, out: ParsedDependency[]): void {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return;
  }
  const sections: Array<[string, boolean]> = [
    ['dependencies', false],
    ['devDependencies', true],
    ['peerDependencies', false],
  ];
  for (const [key, isDev] of sections) {
    const map = obj[key];
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    for (const [name, rawVer] of Object.entries(map as Record<string, unknown>)) {
      const spec = String(rawVer ?? '');
      const cls = classifyVersionSpec(spec);
      out.push({ manifest: manifestPath, ecosystem: 'npm', name, versionSpec: spec, dev: isDev, pinned: cls.pinned, pinKind: cls.pinKind, licenseHint: '', flags: cls.flags });
    }
  }
}

function parseRequirementsTxt(manifestPath: string, content: string, out: ParsedDependency[]): void {
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line || line.startsWith('-')) continue;
    const match = /^([A-Za-z0-9_.\-\[\]]+)\s*(==|>=|<=|~=|!=|>|<)?\s*(.*)$/.exec(line);
    if (!match) continue;
    const name = match[1];
    const op = match[2] ?? '';
    const ver = match[3] ?? '';
    const spec = op ? `${op}${ver}` : ver;
    const isPinned = op === '==';
    const cls = isPinned ? { pinKind: 'pinned' as const, pinned: true, flags: [] } : classifyVersionSpec(spec || '*');
    out.push({ manifest: manifestPath, ecosystem: 'pypi', name, versionSpec: spec, dev: false, pinned: cls.pinned, pinKind: cls.pinKind, licenseHint: '', flags: cls.flags });
  }
}

function parseGoMod(manifestPath: string, content: string, out: ParsedDependency[]): void {
  let inRequire = false;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.split('//')[0].trim();
    if (line.startsWith('require (')) { inRequire = true; continue; }
    if (inRequire && line === ')') { inRequire = false; continue; }
    const reqLine = inRequire ? line : (line.startsWith('require ') ? line.slice(8).trim() : '');
    if (!reqLine) continue;
    const parts = reqLine.split(/\s+/);
    if (parts.length >= 2) {
      const cls = classifyVersionSpec(parts[1]);
      out.push({ manifest: manifestPath, ecosystem: 'go', name: parts[0], versionSpec: parts[1], dev: false, pinned: cls.pinned, pinKind: cls.pinKind, licenseHint: '', flags: cls.flags });
    }
  }
}

function parseCargoToml(manifestPath: string, content: string, out: ParsedDependency[]): void {
  let section = '';
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const secMatch = /^\[([^\]]+)\]$/.exec(line);
    if (secMatch) { section = secMatch[1].trim(); continue; }
    if (section !== 'dependencies' && section !== 'dev-dependencies') continue;
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const name = kv[1];
    const rhs = kv[2].trim();
    const verMatch = /"([^"]+)"/.exec(rhs);
    const spec = verMatch ? verMatch[1] : rhs;
    const cls = classifyVersionSpec(spec);
    out.push({ manifest: manifestPath, ecosystem: 'cargo', name, versionSpec: spec, dev: section === 'dev-dependencies', pinned: cls.pinned, pinKind: cls.pinKind, licenseHint: '', flags: cls.flags });
  }
}

function parseComposerJson(manifestPath: string, content: string, out: ParsedDependency[]): void {
  let obj: Record<string, unknown>;
  try { obj = JSON.parse(content) as Record<string, unknown>; } catch { return; }
  for (const [key, dev] of [['require', false], ['require-dev', true]] as Array<[string, boolean]>) {
    const map = obj[key];
    if (!map || typeof map !== 'object') continue;
    for (const [name, rawVer] of Object.entries(map as Record<string, unknown>)) {
      if (name === 'php' || name.startsWith('ext-')) continue;
      const spec = String(rawVer ?? '');
      const cls = classifyVersionSpec(spec);
      out.push({ manifest: manifestPath, ecosystem: 'composer', name, versionSpec: spec, dev, pinned: cls.pinned, pinKind: cls.pinKind, licenseHint: '', flags: cls.flags });
    }
  }
}

export function analyzeDependencyManifests(files: Record<string, string>): ManifestAnalysisResult {
  const dependencies: ParsedDependency[] = [];
  const warnings: string[] = [];
  let hasLockfile = false;
  let hasManifest = false;

  for (const [rawPath, content] of Object.entries(files)) {
    const norm = rawPath.replace(/\\/g, '/');
    const name = norm.split('/').pop()?.toLowerCase() ?? norm.toLowerCase();

    if (['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'cargo.lock', 'poetry.lock', 'composer.lock', 'gemfile.lock', 'go.sum'].includes(name)) {
      hasLockfile = true;
      continue;
    }

    if (name === 'package.json') { hasManifest = true; parsePackageJson(norm, content, dependencies); }
    else if (name === 'requirements.txt' || name.endsWith('-requirements.txt')) { hasManifest = true; parseRequirementsTxt(norm, content, dependencies); }
    else if (name === 'go.mod') { hasManifest = true; parseGoMod(norm, content, dependencies); }
    else if (name === 'cargo.toml') { hasManifest = true; parseCargoToml(norm, content, dependencies); }
    else if (name === 'composer.json') { hasManifest = true; parseComposerJson(norm, content, dependencies); }
  }

  const counts = new Map<string, number>();
  for (const d of dependencies) {
    const k = `${d.ecosystem}:${d.name}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const duplicates = [...counts.entries()].filter(([, c]) => c > 1).map(([k]) => k);

  if (hasManifest && !hasLockfile) warnings.push('No lockfile detected. Dependency versions may drift across installs.');
  if (dependencies.length > 150) warnings.push(`Large dependency count (${dependencies.length} direct packages).`);
  const wildcards = dependencies.filter((d) => d.pinKind === 'wildcard').length;
  if (wildcards > 0) warnings.push(`${wildcards} package(s) use wildcard or "latest" version specs.`);
  const gitDeps = dependencies.filter((d) => d.pinKind === 'git' || d.pinKind === 'url').length;
  if (gitDeps > 0) warnings.push(`${gitDeps} package(s) pull directly from Git or HTTP URLs.`);

  return { dependencies, warnings, hasLockfile, duplicates };
}

