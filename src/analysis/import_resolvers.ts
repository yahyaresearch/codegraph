import { dirname, posix } from 'node:path';

export type ResolvedEdgeKind = 'import' | 'require' | 'include' | 'dynamic' | 'type_only';

export interface ExtractedImportEdge {
  fromPath: string;
  toPath: string;
  specifier: string;
  kind: ResolvedEdgeKind;
  resolved: boolean;
  line: number;
}

export interface TsConfigAliases {
  baseUrl: string;
  paths: Record<string, string[]>;
}

export interface ImportResolutionContext {
  allPaths: Set<string>;
  lowerToPath: Map<string, string>;
  tsConfig: TsConfigAliases;
  goModulePath: string;
}

export interface ImportExtractionResult {
  edges: ExtractedImportEdge[];
  externalPackages: Map<string, { ecosystem: string; count: number; sampleFile: string }>;
}

const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function recordExternal(
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
  ecosystem: string,
  rawName: string,
  sampleFile: string,
): void {
  const clean = rawName.trim();
  if (!clean) return;
  const key = `${ecosystem}:${clean}`;
  const prev = externals.get(key);
  if (prev) prev.count += 1;
  else externals.set(key, { ecosystem, count: 1, sampleFile });
}

function parseJsonLoose(raw: string): Record<string, unknown> | null {
  try {
    const stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const parsed = JSON.parse(stripped) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function buildResolutionContext(files: Record<string, string>): ImportResolutionContext {
  const allPaths = new Set<string>();
  const lowerToPath = new Map<string, string>();
  let tsConfig: TsConfigAliases = { baseUrl: '', paths: {} };
  let goModulePath = '';

  for (const rawPath of Object.keys(files)) {
    const norm = normalizePath(rawPath);
    allPaths.add(norm);
    lowerToPath.set(norm.toLowerCase(), norm);

    if (norm.toLowerCase() === 'tsconfig.json' || norm.toLowerCase().endsWith('/tsconfig.json')) {
      const parsed = parseJsonLoose(files[rawPath]);
      const compilerOptions = parsed?.compilerOptions as Record<string, unknown> | undefined;
      if (compilerOptions && !tsConfig.baseUrl && typeof compilerOptions.baseUrl === 'string') {
        tsConfig.baseUrl = compilerOptions.baseUrl.replace(/^\.\//, '').replace(/\/+$/, '');
      }
      const rawPaths = compilerOptions?.paths as Record<string, unknown> | undefined;
      if (rawPaths && typeof rawPaths === 'object') {
        for (const [k, v] of Object.entries(rawPaths)) {
          if (Array.isArray(v)) {
            tsConfig.paths[k] = v.filter((x): x is string => typeof x === 'string');
          }
        }
      }
    }

    if (norm.toLowerCase() === 'go.mod') {
      const match = /^module\s+([^\s]+)/m.exec(files[rawPath]);
      if (match) goModulePath = match[1].trim();
    }
  }

  return { allPaths, lowerToPath, tsConfig, goModulePath };
}

function tryCandidatePaths(ctx: ImportResolutionContext, candidate: string, exts: string[], indexFiles: string[]): string | null {
  const base = normalizePath(posix.normalize(candidate));
  if (ctx.allPaths.has(base)) return base;
  const lowerHit = ctx.lowerToPath.get(base.toLowerCase());
  if (lowerHit) return lowerHit;

  for (const ext of exts) {
    const withExt = `${base}${ext}`;
    if (ctx.allPaths.has(withExt)) return withExt;
    const low = ctx.lowerToPath.get(withExt.toLowerCase());
    if (low) return low;
  }

  // Handle TypeScript ESM .js -> .ts specifier remapping.
  if (/\.(js|jsx|mjs|cjs)$/i.test(base)) {
    const stem = base.replace(/\.(js|jsx|mjs|cjs)$/i, '');
    for (const ext of ['.ts', '.tsx', '.mts', '.cts']) {
      const alt = `${stem}${ext}`;
      if (ctx.allPaths.has(alt)) return alt;
    }
  }

  for (const idx of indexFiles) {
    const joined = normalizePath(posix.join(base, idx));
    if (ctx.allPaths.has(joined)) return joined;
    const low = ctx.lowerToPath.get(joined.toLowerCase());
    if (low) return low;
  }
  return null;
}

function resolveJsSpecifier(ctx: ImportResolutionContext, fromPath: string, spec: string): string | null {
  const clean = spec.split('?')[0].split('#')[0].trim();
  if (!clean) return null;

  if (clean.startsWith('./') || clean.startsWith('../')) {
    const dir = posix.dirname(fromPath);
    return tryCandidatePaths(ctx, posix.join(dir, clean), JS_EXTS, ['index.ts', 'index.tsx', 'index.js', 'index.jsx', 'index.mjs']);
  }

  for (const [alias, targets] of Object.entries(ctx.tsConfig.paths)) {
    const starIdx = alias.indexOf('*');
    if (starIdx === -1) {
      if (clean === alias) {
        for (const t of targets) {
          const base = ctx.tsConfig.baseUrl ? posix.join(ctx.tsConfig.baseUrl, t) : t;
          const hit = tryCandidatePaths(ctx, base, JS_EXTS, ['index.ts', 'index.js']);
          if (hit) return hit;
        }
      }
      continue;
    }
    const prefix = alias.slice(0, starIdx);
    const suffix = alias.slice(starIdx + 1);
    if (clean.startsWith(prefix) && clean.endsWith(suffix)) {
      const matched = clean.slice(prefix.length, clean.length - suffix.length);
      for (const t of targets) {
        const replaced = t.replace('*', matched);
        const base = ctx.tsConfig.baseUrl ? posix.join(ctx.tsConfig.baseUrl, replaced) : replaced;
        const hit = tryCandidatePaths(ctx, base, JS_EXTS, ['index.ts', 'index.js']);
        if (hit) return hit;
      }
    }
  }

  if (ctx.tsConfig.baseUrl && !clean.startsWith('@') && !clean.startsWith('node:')) {
    const hit = tryCandidatePaths(ctx, posix.join(ctx.tsConfig.baseUrl, clean), JS_EXTS, ['index.ts', 'index.js']);
    if (hit) return hit;
  }
  return null;
}

function externalNpmName(spec: string): string {
  if (spec.startsWith('node:')) return spec;
  if (spec.startsWith('@')) return spec.split('/').slice(0, 2).join('/');
  return spec.split('/')[0];
}

function lineNumberAt(text: string, index: number): number {
  let ln = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) ln += 1;
  }
  return ln;
}

function extractJsTsImports(
  fromPath: string,
  content: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
): void {
  const staticRe = /(?:^|[\s;])(import|export)\s+(type\s+)?(?:[^'";]+?\s+from\s+)?['"]([^'"]+)['"]/gm;
  let m: RegExpExecArray | null;
  while ((m = staticRe.exec(content)) !== null) {
    const isType = Boolean(m[2]);
    const spec = m[3];
    const line = lineNumberAt(content, m.index);
    const resolved = resolveJsSpecifier(ctx, fromPath, spec);
    if (resolved) {
      edges.push({ fromPath, toPath: resolved, specifier: spec, kind: isType ? 'type_only' : 'import', resolved: true, line });
    } else if (!spec.startsWith('.')) {
      recordExternal(externals, 'npm', externalNpmName(spec), fromPath);
    }
  }

  const requireRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = requireRe.exec(content)) !== null) {
    const spec = m[1];
    const line = lineNumberAt(content, m.index);
    const resolved = resolveJsSpecifier(ctx, fromPath, spec);
    if (resolved) {
      edges.push({ fromPath, toPath: resolved, specifier: spec, kind: 'require', resolved: true, line });
    } else if (!spec.startsWith('.')) {
      recordExternal(externals, 'npm', externalNpmName(spec), fromPath);
    }
  }

  const dynRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynRe.exec(content)) !== null) {
    const spec = m[1];
    const line = lineNumberAt(content, m.index);
    const resolved = resolveJsSpecifier(ctx, fromPath, spec);
    if (resolved) {
      edges.push({ fromPath, toPath: resolved, specifier: spec, kind: 'dynamic', resolved: true, line });
    } else if (!spec.startsWith('.')) {
      recordExternal(externals, 'npm', externalNpmName(spec), fromPath);
    }
  }
}

function resolvePythonSpecifier(ctx: ImportResolutionContext, fromPath: string, spec: string): string | null {
  const clean = spec.trim();
  if (!clean) return null;
  if (clean.startsWith('.')) {
    let dots = 0;
    while (clean[dots] === '.') dots += 1;
    const rest = clean.slice(dots).replace(/\./g, '/');
    let dir = posix.dirname(fromPath);
    for (let i = 1; i < dots; i += 1) dir = posix.dirname(dir);
    const candidate = rest ? posix.join(dir, rest) : dir;
    return tryCandidatePaths(ctx, candidate, ['.py'], ['__init__.py']);
  }
  const asPath = clean.replace(/\./g, '/');
  return (
    tryCandidatePaths(ctx, asPath, ['.py'], ['__init__.py']) ??
    tryCandidatePaths(ctx, `src/${asPath}`, ['.py'], ['__init__.py'])
  );
}

function extractPythonImports(
  fromPath: string,
  content: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
): void {
  const re = /^\s*(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.,\s]+))/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const line = lineNumberAt(content, m.index);
    if (m[1]) {
      const spec = m[1];
      const resolved = resolvePythonSpecifier(ctx, fromPath, spec);
      if (resolved) edges.push({ fromPath, toPath: resolved, specifier: spec, kind: 'import', resolved: true, line });
      else if (!spec.startsWith('.')) recordExternal(externals, 'pypi', spec.split('.')[0], fromPath);
    } else if (m[2]) {
      for (const part of m[2].split(',')) {
        const mod = part.trim().split(/\s+as\s+/i)[0].trim();
        if (!mod) continue;
        const resolved = resolvePythonSpecifier(ctx, fromPath, mod);
        if (resolved) edges.push({ fromPath, toPath: resolved, specifier: mod, kind: 'import', resolved: true, line });
        else recordExternal(externals, 'pypi', mod.split('.')[0], fromPath);
      }
    }
  }
}

function extractGoImports(
  fromPath: string,
  content: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
): void {
  const singleRe = /^\s*import\s+(?:[A-Za-z0-9_.]+\s+)?["`]([^"`]+)["`]/gm;
  let m: RegExpExecArray | null;
  const specs: Array<{ spec: string; line: number }> = [];
  while ((m = singleRe.exec(content)) !== null) {
    specs.push({ spec: m[1], line: lineNumberAt(content, m.index) });
  }
  const blockRe = /import\s*\(([\s\S]*?)\)/g;
  while ((m = blockRe.exec(content)) !== null) {
    const baseLine = lineNumberAt(content, m.index);
    const lines = m[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const lm = /["`]([^"`]+)["`]/.exec(lines[i]);
      if (lm) specs.push({ spec: lm[1], line: baseLine + i });
    }
  }
  for (const s of specs) {
    if (ctx.goModulePath && s.spec.startsWith(`${ctx.goModulePath}/`)) {
      const rel = s.spec.slice(ctx.goModulePath.length + 1);
      const match = [...ctx.allPaths].find((p) => p.endsWith('.go') && dirname(p) === rel);
      if (match) {
        edges.push({ fromPath, toPath: match, specifier: s.spec, kind: 'import', resolved: true, line: s.line });
        continue;
      }
    }
    if (s.spec.includes('.')) recordExternal(externals, 'go', s.spec.split('/').slice(0, 3).join('/'), fromPath);
  }
}

function extractRustImports(
  fromPath: string,
  content: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
): void {
  const dir = posix.dirname(fromPath);
  const modRe = /^\s*(?:pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/gm;
  let m: RegExpExecArray | null;
  while ((m = modRe.exec(content)) !== null) {
    const modName = m[1];
    const resolved =
      tryCandidatePaths(ctx, posix.join(dir, modName), ['.rs'], ['mod.rs']) ??
      tryCandidatePaths(ctx, posix.join(dir, fromPath.endsWith('mod.rs') ? '' : posix.basename(fromPath, '.rs'), modName), ['.rs'], ['mod.rs']);
    if (resolved) edges.push({ fromPath, toPath: resolved, specifier: modName, kind: 'import', resolved: true, line: lineNumberAt(content, m.index) });
  }

  const useRe = /^\s*(?:pub\s+)?use\s+([A-Za-z_][A-Za-z0-9_:]*)/gm;
  while ((m = useRe.exec(content)) !== null) {
    const full = m[1];
    if (full.startsWith('crate::')) {
      const seg = full.slice(7).split('::')[0];
      const resolved = tryCandidatePaths(ctx, `src/${seg}`, ['.rs'], ['mod.rs']);
      if (resolved) edges.push({ fromPath, toPath: resolved, specifier: full, kind: 'import', resolved: true, line: lineNumberAt(content, m.index) });
    } else if (!full.startsWith('std::') && !full.startsWith('core::') && !full.startsWith('self::') && !full.startsWith('super::')) {
      recordExternal(externals, 'cargo', full.split('::')[0], fromPath);
    }
  }
}

function extractCIncludes(
  fromPath: string,
  content: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
): void {
  const re = /^\s*#\s*include\s*"([^"]+)"/gm;
  let m: RegExpExecArray | null;
  const dir = posix.dirname(fromPath);
  while ((m = re.exec(content)) !== null) {
    const spec = m[1];
    const resolved =
      tryCandidatePaths(ctx, posix.join(dir, spec), [], []) ??
      tryCandidatePaths(ctx, spec, [], []) ??
      tryCandidatePaths(ctx, `include/${spec}`, [], []);
    if (resolved) edges.push({ fromPath, toPath: resolved, specifier: spec, kind: 'include', resolved: true, line: lineNumberAt(content, m.index) });
  }
}

function extractJavaKotlinImports(
  fromPath: string,
  content: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
  ext: string,
): void {
  const re = /^\s*import\s+(?:static\s+)?([A-Za-z0-9_.]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const pkg = m[1].replace(/\.\*$/, '');
    const asPath = pkg.replace(/\./g, '/');
    const resolved =
      tryCandidatePaths(ctx, asPath, [ext], []) ??
      tryCandidatePaths(ctx, `src/main/java/${asPath}`, [ext], []) ??
      tryCandidatePaths(ctx, `src/main/kotlin/${asPath}`, [ext], []);
    if (resolved) edges.push({ fromPath, toPath: resolved, specifier: pkg, kind: 'import', resolved: true, line: lineNumberAt(content, m.index) });
    else if (!pkg.startsWith('java.') && !pkg.startsWith('javax.') && !pkg.startsWith('kotlin.')) {
      recordExternal(externals, 'maven', pkg.split('.').slice(0, 2).join('.'), fromPath);
    }
  }
}

function extractPhpRubyImports(
  fromPath: string,
  content: string,
  language: string,
  ctx: ImportResolutionContext,
  edges: ExtractedImportEdge[],
  externals: Map<string, { ecosystem: string; count: number; sampleFile: string }>,
): void {
  const dir = posix.dirname(fromPath);
  let m: RegExpExecArray | null;
  if (language === 'php') {
    const reqRe = /\b(?:require|require_once|include|include_once)\s*\(?\s*['"]([^'"]+)['"]/g;
    while ((m = reqRe.exec(content)) !== null) {
      const resolved = tryCandidatePaths(ctx, posix.join(dir, m[1]), ['.php'], []);
      if (resolved) edges.push({ fromPath, toPath: resolved, specifier: m[1], kind: 'require', resolved: true, line: lineNumberAt(content, m.index) });
    }
    const useRe = /^\s*use\s+([A-Za-z0-9_\\]+)/gm;
    while ((m = useRe.exec(content)) !== null) {
      const clean = m[1].replace(/\\/g, '/').replace(/^\/+/, '');
      const resolved = tryCandidatePaths(ctx, clean, ['.php'], []) ?? tryCandidatePaths(ctx, `src/${clean}`, ['.php'], []);
      if (resolved) edges.push({ fromPath, toPath: resolved, specifier: m[1], kind: 'import', resolved: true, line: lineNumberAt(content, m.index) });
    }
  } else if (language === 'ruby') {
    const relRe = /\brequire_relative\s+['"]([^'"]+)['"]/g;
    while ((m = relRe.exec(content)) !== null) {
      const resolved = tryCandidatePaths(ctx, posix.join(dir, m[1]), ['.rb'], []);
      if (resolved) edges.push({ fromPath, toPath: resolved, specifier: m[1], kind: 'require', resolved: true, line: lineNumberAt(content, m.index) });
    }
    const reqRe = /\brequire\s+['"]([^'"]+)['"]/g;
    while ((m = reqRe.exec(content)) !== null) {
      if (m[1].includes('/')) {
        const resolved = tryCandidatePaths(ctx, `lib/${m[1]}`, ['.rb'], []);
        if (resolved) {
          edges.push({ fromPath, toPath: resolved, specifier: m[1], kind: 'require', resolved: true, line: lineNumberAt(content, m.index) });
          continue;
        }
      }
      recordExternal(externals, 'rubygems', m[1].split('/')[0], fromPath);
    }
  }
}

export function extractAllImports(
  files: Record<string, string>,
  languagesByPath: Record<string, string>,
): ImportExtractionResult {
  const ctx = buildResolutionContext(files);
  const edges: ExtractedImportEdge[] = [];
  const externalPackages = new Map<string, { ecosystem: string; count: number; sampleFile: string }>();

  for (const [rawPath, content] of Object.entries(files)) {
    const fromPath = normalizePath(rawPath);
    const lang = languagesByPath[rawPath] ?? languagesByPath[fromPath] ?? 'other';
    if (lang === 'typescript' || lang === 'tsx' || lang === 'javascript' || lang === 'jsx') {
      extractJsTsImports(fromPath, content, ctx, edges, externalPackages);
    } else if (lang === 'python') {
      extractPythonImports(fromPath, content, ctx, edges, externalPackages);
    } else if (lang === 'go') {
      extractGoImports(fromPath, content, ctx, edges, externalPackages);
    } else if (lang === 'rust') {
      extractRustImports(fromPath, content, ctx, edges, externalPackages);
    } else if (lang === 'c' || lang === 'cpp' || lang === 'objc') {
      extractCIncludes(fromPath, content, ctx, edges);
    } else if (lang === 'java' || lang === 'kotlin') {
      extractJavaKotlinImports(fromPath, content, ctx, edges, externalPackages, lang === 'java' ? '.java' : '.kt');
    } else if (lang === 'php' || lang === 'ruby') {
      extractPhpRubyImports(fromPath, content, lang, ctx, edges, externalPackages);
    } else if (lang === 'csharp') {
      const usingRe = /^\s*using\s+([A-Za-z0-9_.]+)\s*;/gm;
      let m: RegExpExecArray | null;
      while ((m = usingRe.exec(content)) !== null) {
        if (!m[1].startsWith('System')) recordExternal(externalPackages, 'nuget', m[1].split('.')[0], fromPath);
      }
    } else if (lang === 'dart' || lang === 'swift') {
      const impRe = /^\s*import\s+['"]?([A-Za-z0-9_.:/\-]+)['"]?/gm;
      let m: RegExpExecArray | null;
      while ((m = impRe.exec(content)) !== null) {
        const spec = m[1];
        if (spec.endsWith('.dart')) {
          const hit = tryCandidatePaths(ctx, posix.join(posix.dirname(fromPath), spec), [], []);
          if (hit) edges.push({ fromPath, toPath: hit, specifier: spec, kind: 'import', resolved: true, line: lineNumberAt(content, m.index) });
        }
      }
    }
  }

  // Deduplicate identical (from, to, kind) edges while keeping first occurrence.
  const seen = new Set<string>();
  const deduped: ExtractedImportEdge[] = [];
  for (const e of edges) {
    if (e.fromPath === e.toPath) continue;
    const key = `${e.fromPath}|${e.toPath}|${e.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(e);
  }

  return { edges: deduped, externalPackages };
}

