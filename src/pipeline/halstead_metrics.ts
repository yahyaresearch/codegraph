import type { HalsteadMetrics, MaintainabilityGrade } from '../types.ts';

const KEYWORD_OPERATORS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break',
  'continue', 'return', 'throw', 'try', 'catch', 'finally', 'new', 'delete',
  'typeof', 'instanceof', 'void', 'in', 'of', 'await', 'async', 'yield',
  'function', 'class', 'extends', 'implements', 'interface', 'type', 'import',
  'export', 'from', 'as', 'const', 'let', 'var',
]);

const MULTI_CHAR_OPERATORS = [
  '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=', '...',
  '==', '!=', '<=', '>=', '&&', '||', '??', '=>', '++', '--', '**',
  '<<', '>>', '+=', '-=', '*=', '/=', '%=', '?.',
];

const SINGLE_CHAR_OPERATORS = new Set([
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '&', '|', '^', '~', '?', ':', '.', ',', ';', '(', '[', '{',
]);

export interface HalsteadTokenStream {
  operators: string[];
  operands: string[];
}

/**
 * Tokenizes TS/JS source into Halstead operators and operands while skipping
 * comments and treating string/template literals as operand tokens.
 */
export function tokenizeHalsteadStream(source: string): HalsteadTokenStream {
  const operators: string[] = [];
  const operands: string[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && i + 1 < len && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      let literal = ch;
      i += 1;
      while (i < len) {
        const cur = source[i];
        literal += cur;
        if (cur === '\\' && i + 1 < len) { i += 1; literal += source[i]; i += 1; continue; }
        if (cur === quote) { i += 1; break; }
        i += 1;
      }
      operands.push(literal.length > 48 ? `${quote}STR_${literal.length}${quote}` : literal);
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let num = ch;
      i += 1;
      while (i < len && /[0-9a-fA-FxXoObBn._]/.test(source[i])) { num += source[i]; i += 1; }
      operands.push(num);
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let ident = ch;
      i += 1;
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) { ident += source[i]; i += 1; }
      if (KEYWORD_OPERATORS.has(ident)) operators.push(ident);
      else operands.push(ident);
      continue;
    }

    const multi = MULTI_CHAR_OPERATORS.find((op) => source.startsWith(op, i));
    if (multi) {
      operators.push(multi);
      i += multi.length;
      continue;
    }

    if (SINGLE_CHAR_OPERATORS.has(ch)) operators.push(ch);
    i += 1;
  }

  return { operators, operands };
}

/** Maps a normalized Maintainability Index `[0..100]` to a letter grade. */
export function classifyMaintainabilityGrade(maintainabilityIndex: number): MaintainabilityGrade {
  if (maintainabilityIndex >= 85) return 'A';
  if (maintainabilityIndex >= 65) return 'B';
  if (maintainabilityIndex >= 45) return 'C';
  if (maintainabilityIndex >= 20) return 'D';
  return 'F';
}

/**
 * Computes Halstead complexity metrics (vocabulary, volume, difficulty, effort,
 * estimated bugs) and normalized Maintainability Index (`[0..100]`).
 */
export function computeHalsteadMetrics(
  filePath: string,
  source: string,
  cyclomaticComplexity: number,
  logicalLoc: number,
): HalsteadMetrics {
  const { operators, operands } = tokenizeHalsteadStream(source);
  const n1 = new Set(operators).size;
  const n2 = new Set(operands).size;
  const N1 = operators.length;
  const N2 = operands.length;

  const vocabulary = n1 + n2;
  const programLength = N1 + N2;
  const calculatedLength = (n1 > 0 ? n1 * Math.log2(n1) : 0) + (n2 > 0 ? n2 * Math.log2(n2) : 0);
  const volume = vocabulary > 1 ? programLength * Math.log2(vocabulary) : 0;
  const difficulty = n2 > 0 ? (n1 / 2) * (N2 / n2) : 0;
  const effort = difficulty * volume;
  const rawMi =
    171 - 5.2 * Math.log(Math.max(1, volume)) - 0.23 * Math.max(1, cyclomaticComplexity) - 16.2 * Math.log(Math.max(1, logicalLoc));
  const maintainabilityIndex = Number(Math.max(0, Math.min(100, (rawMi * 100) / 171)).toFixed(2));

  return {
    filePath: filePath.replace(/\\/g, '/'),
    distinctOperators: n1,
    distinctOperands: n2,
    totalOperators: N1,
    totalOperands: N2,
    vocabulary,
    programLength,
    calculatedLength: Number(calculatedLength.toFixed(2)),
    volume: Number(volume.toFixed(2)),
    difficulty: Number(difficulty.toFixed(2)),
    effort: Number(effort.toFixed(2)),
    timeSeconds: Number((effort / 18).toFixed(2)),
    estimatedBugs: Number((volume / 3000).toFixed(4)),
    maintainabilityIndex,
    grade: classifyMaintainabilityGrade(maintainabilityIndex),
  };
}

/** Computes average Maintainability Index across module Halstead reports. */
export function computeAverageMaintainability(metrics: HalsteadMetrics[]): number {
  if (metrics.length === 0) return 100;
  return Number((metrics.reduce((acc, m) => acc + m.maintainabilityIndex, 0) / metrics.length).toFixed(2));
}
