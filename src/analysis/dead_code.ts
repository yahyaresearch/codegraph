import type { GraphModuleMetrics } from './graph_builder.ts';

export type DeadCodeKind = 'file' | 'export' | 'function' | 'class' | 'unreachable';
export type DeadCodeConfidence = 'high' | 'medium' | 'low';

export interface DeadCodeFinding {
  path: string;
  symbol: string;
  kind: DeadCodeKind;
  line: number;
  confidence: DeadCodeConfidence;
  reason: string;
}

const CONFIG_PATH_RE = /(^|\/)(vite|webpack|rollup|eslint|prettier|babel|jest|vitest|tailwind|postcss|next|nuxt|tsconfig|config)\b|\.(config|d)\.(ts|js|mjs|cjs)$/i;
const EXPORT_NAME_RE = /^\s*export\s+(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;
const UNREACHABLE_RE = /^\s*(return\b[^;]*;|throw\b[^;]*;)\s*$/;
const JS_LOCAL_FN_RE = /^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm;
const JS_LOCAL_CLASS_RE = /^\s*class\s+([A-Za-z_$][\w$]*)\b/gm;

function countOccurrences(haystack: string, word: string): number {
  const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
  const m = haystack.match(re);
  return m ? m.length : 0;
}

function lineNumberAt(text: string, index: number): number {
  let ln = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) ln += 1;
  }
  return ln;
}

function findUnusedFiles(modules: GraphModuleMetrics[]): DeadCodeFinding[] {
  const out: DeadCodeFinding[] = [];
  for (const mod of modules) {
    if (mod.isTest || mod.isEntry || mod.fanIn > 0) continue;
    if (CONFIG_PATH_RE.test(mod.path)) continue;
    if (mod.path.endsWith('.json') || mod.path.endsWith('.md') || mod.path.endsWith('.css') || mod.path.endsWith('.html')) continue;
    if (!['typescript', 'tsx', 'javascript', 'jsx', 'python', 'go', 'rust'].includes(mod.language)) continue;
    if (/(^|\/)(routes|handlers|migrations|scripts|bin|views|pages)\//i.test(mod.path)) continue;

    out.push({
      path: mod.path,
      symbol: '',
      kind: 'file',
      line: 1,
      confidence: mod.fanOut === 0 ? 'medium' : 'low',
      reason: 'No other scanned file imports this module. Verify it is not loaded dynamically or used as an external entry point.',
    });
  }
  return out;
}

function findUnusedExports(
  files: Record<string, string>,
  languagesByPath: Record<string, string>,
): DeadCodeFinding[] {
  const jsEntries = Object.entries(files).filter(([p]) => {
    const l = languagesByPath[p] ?? 'other';
    return l === 'typescript' || l === 'tsx' || l === 'javascript' || l === 'jsx';
  });
  if (jsEntries.length === 0) return [];

  // Aggregate combined reference counts across all JS/TS files (conservative).
  const corpus = new Map<string, string>();
  for (const [p, content] of jsEntries) corpus.set(p, content);
  const fullText = jsEntries.map(([, c]) => c).join('\n');
  const out: DeadCodeFinding[] = [];

  for (const [p, content] of jsEntries) {
    if (/(\.test\.|\.spec\.|index\.(ts|js)$|main\.(ts|js)$)/i.test(p)) continue;
    EXPORT_NAME_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = EXPORT_NAME_RE.exec(content)) !== null) {
      const sym = m[1];
      if (sym.length <= 2 || sym === 'default' || sym === 'mount' || sym === 'handler') continue;
      // Total occurrences across repo minus local declaration occurrences inside defining file.
      const totalHits = countOccurrences(fullText, sym);
      const localHits = countOccurrences(corpus.get(p) ?? '', sym);
      const externalHits = totalHits - localHits;
      if (externalHits <= 0) {
        out.push({
          path: p,
          symbol: sym,
          kind: 'export',
          line: lineNumberAt(content, m.index),
          confidence: localHits <= 1 ? 'high' : 'low',
          reason: localHits <= 1
            ? `Export "${sym}" is not referenced anywhere else in this workspace.`
            : `Export "${sym}" is used locally but never imported by another file; consider removing "export".`,
        });
      }
    }
  }
  return out;
}

function findUnusedLocalsAndUnreachable(
  files: Record<string, string>,
  languagesByPath: Record<string, string>,
): DeadCodeFinding[] {
  const out: DeadCodeFinding[] = [];

  for (const [p, content] of Object.entries(files)) {
    const lang = languagesByPath[p] ?? 'other';
    if (!['typescript', 'tsx', 'javascript', 'jsx'].includes(lang)) continue;
    if (/(\.test\.|\.spec\.)/i.test(p)) continue;

    JS_LOCAL_FN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = JS_LOCAL_FN_RE.exec(content)) !== null) {
      const name = m[1];
      if (name.length <= 2 || name.startsWith('_')) continue;
      const before = content.slice(Math.max(0, m.index - 16), m.index);
      if (/\bexport\b/.test(before)) continue;
      const hits = countOccurrences(content, name);
      if (hits <= 1) {
        out.push({
          path: p,
          symbol: name,
          kind: 'function',
          line: lineNumberAt(content, m.index),
          confidence: 'medium',
          reason: `Local function "${name}" appears only at its declaration in this file.`,
        });
      }
    }

    JS_LOCAL_CLASS_RE.lastIndex = 0;
    while ((m = JS_LOCAL_CLASS_RE.exec(content)) !== null) {
      const name = m[1];
      const before = content.slice(Math.max(0, m.index - 16), m.index);
      if (/\bexport\b/.test(before)) continue;
      if (countOccurrences(content, name) <= 1) {
        out.push({
          path: p,
          symbol: name,
          kind: 'class',
          line: lineNumberAt(content, m.index),
          confidence: 'medium',
          reason: `Local class "${name}" appears unused inside this file.`,
        });
      }
    }

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length - 1; i += 1) {
      if (!UNREACHABLE_RE.test(lines[i])) continue;
      const next = lines[i + 1].trim();
      if (!next || next.startsWith('}') || next.startsWith('//') || next.startsWith('/*') || next.startsWith('case ') || next.startsWith('default:')) {
        continue;
      }
      if (/^(function|const|let|var|class|export|break)/.test(next) && !/^\s/.test(lines[i + 1])) continue;
      out.push({
        path: p,
        symbol: '',
        kind: 'unreachable',
        line: i + 2,
        confidence: 'low',
        reason: 'Statement immediately follows a return or throw on the previous line.',
      });
    }
  }

  return out;
}

export function detectConservativeDeadCode(params: {
  modules: GraphModuleMetrics[];
  files: Record<string, string>;
  languagesByPath: Record<string, string>;
}): DeadCodeFinding[] {
  return [
    ...findUnusedFiles(params.modules),
    ...findUnusedExports(params.files, params.languagesByPath),
    ...findUnusedLocalsAndUnreachable(params.files, params.languagesByPath),
  ];
}

