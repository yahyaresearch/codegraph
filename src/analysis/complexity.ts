import { computeHalsteadMetrics } from '../pipeline/halstead_metrics.ts';

export interface FunctionMetric {
  name: string;
  lineStart: number;
  lineEnd: number;
  lengthLines: number;
  paramCount: number;
  cyclomatic: number;
  cognitive: number;
  maxNesting: number;
}

export interface FileComplexityResult {
  path: string;
  language: string;
  loc: number;
  cyclomatic: number;
  cognitive: number;
  maxNesting: number;
  halsteadVolume: number;
  maintainabilityIndex: number;
  functions: FunctionMetric[];
}

const BRANCH_RE = /\b(if|else\s+if|elif|for|foreach|while|case|catch|except|when|and|or)\b|&&|\|\||\?/g;
const NESTING_OPEN_RE = /\b(if|for|foreach|while|switch|try|catch|def|elif|match|select)\b/;

function countParams(paramText: string): number {
  const clean = paramText.trim();
  if (!clean) return 0;
  let depth = 0;
  let count = 1;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === '<' || ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === '>' || ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) count += 1;
  }
  return count;
}

function measureCyclomatic(source: string): number {
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const matches = stripped.match(BRANCH_RE);
  return 1 + (matches ? matches.length : 0);
}

function measureCognitiveAndNesting(source: string, isPython: boolean): { cognitive: number; maxNesting: number } {
  const lines = source.split(/\r?\n/);
  let cognitive = 0;
  let nesting = 0;
  let maxNesting = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) continue;

    if (isPython) {
      const indent = raw.match(/^\s*/)?.[0].length ?? 0;
      nesting = Math.max(0, Math.floor(indent / 4));
      if (NESTING_OPEN_RE.test(trimmed)) {
        cognitive += 1 + nesting;
        if (nesting + 1 > maxNesting) maxNesting = nesting + 1;
      }
      continue;
    }

    const closes = (trimmed.match(/\}/g) ?? []).length;
    if (trimmed.startsWith('}')) {
      nesting = Math.max(0, nesting - closes);
    }

    if (NESTING_OPEN_RE.test(trimmed)) {
      cognitive += 1 + nesting;
    }
    const opens = (trimmed.match(/\{/g) ?? []).length;
    const net = opens - (trimmed.startsWith('}') ? 0 : closes);
    nesting = Math.max(0, nesting + net);
    if (nesting > maxNesting) maxNesting = nesting;
  }

  return { cognitive, maxNesting };
}

function extractBraceFunctions(lines: string[]): FunctionMetric[] {
  const sigRe = /^\s*(?:export\s+)?(?:async\s+)?(?:public|private|protected|static|final|override\s+)*(?:function\s+([A-Za-z_$][\w$]*)|func\s+(?:\([^)]+\)\s*)?([A-Za-z_][\w]*)|fn\s+([A-Za-z_][\w]*)|([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>|([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\{)/;
  const results: FunctionMetric[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*(if|for|while|switch|catch|constructor\s*\()/.test(line) && !/^\s*constructor\s*\(/.test(line)) continue;
    const m = sigRe.exec(line);
    if (!m) continue;
    const name = m[1] || m[2] || m[3] || m[4] || m[6] || 'anonymous';
    const paramSlice = m[5] ?? m[7] ?? (() => {
      const p = /\(([^)]*)\)/.exec(line);
      return p ? p[1] : '';
    })();

    let depth = 0;
    let opened = false;
    let endIdx = i;
    for (let j = i; j < lines.length && j < i + 600; j += 1) {
      const cur = lines[j];
      const o = (cur.match(/\{/g) ?? []).length;
      const c = (cur.match(/\}/g) ?? []).length;
      if (o > 0) opened = true;
      depth += o - c;
      endIdx = j;
      if (opened && depth <= 0) break;
    }

    const body = lines.slice(i, endIdx + 1).join('\n');
    const cog = measureCognitiveAndNesting(body, false);
    results.push({
      name,
      lineStart: i + 1,
      lineEnd: endIdx + 1,
      lengthLines: endIdx - i + 1,
      paramCount: countParams(paramSlice),
      cyclomatic: measureCyclomatic(body),
      cognitive: cog.cognitive,
      maxNesting: cog.maxNesting,
    });
  }
  return results;
}

function extractPythonFunctions(lines: string[]): FunctionMetric[] {
  const defRe = /^(\s*)(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(([^)]*)\)/;
  const results: FunctionMetric[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const m = defRe.exec(lines[i]);
    if (!m) continue;
    const baseIndent = m[1].length;
    const name = m[2];
    let endIdx = i;
    for (let j = i + 1; j < lines.length && j < i + 500; j += 1) {
      const trimmed = lines[j].trim();
      if (!trimmed || trimmed.startsWith('#')) { endIdx = j; continue; }
      const indent = lines[j].match(/^\s*/)?.[0].length ?? 0;
      if (indent <= baseIndent) break;
      endIdx = j;
    }
    const body = lines.slice(i, endIdx + 1).join('\n');
    const cog = measureCognitiveAndNesting(body, true);
    results.push({
      name,
      lineStart: i + 1,
      lineEnd: endIdx + 1,
      lengthLines: endIdx - i + 1,
      paramCount: countParams(m[3]),
      cyclomatic: measureCyclomatic(body),
      cognitive: cog.cognitive,
      maxNesting: cog.maxNesting,
    });
  }
  return results;
}

export function analyzeFileComplexity(path: string, content: string, language: string): FileComplexityResult {
  const lines = content.split(/\r?\n/);
  const loc = lines.filter((l) => l.trim().length > 0).length;
  const cyclomatic = measureCyclomatic(content);
  const isPython = language === 'python';
  const cog = measureCognitiveAndNesting(content, isPython);
  const functions = isPython ? extractPythonFunctions(lines) : extractBraceFunctions(lines);

  let halsteadVolume = 0;
  let maintainabilityIndex = Math.max(0, Math.min(100, Math.round(100 - cyclomatic * 1.4 - loc * 0.04)));

  if (language === 'typescript' || language === 'tsx' || language === 'javascript' || language === 'jsx') {
    const hm = computeHalsteadMetrics(path, content, cyclomatic, Math.max(1, loc));
    halsteadVolume = hm.volume;
    maintainabilityIndex = hm.maintainabilityIndex;
  }

  return {
    path,
    language,
    loc,
    cyclomatic,
    cognitive: cog.cognitive,
    maxNesting: cog.maxNesting,
    halsteadVolume: Number(halsteadVolume.toFixed(2)),
    maintainabilityIndex: Number(maintainabilityIndex.toFixed(2)),
    functions,
  };
}

