export type QuickLintSeverity = 'error' | 'warning' | 'info';

export interface QuickLintFinding {
  ruleId: string;
  severity: QuickLintSeverity;
  line: number;
  message: string;
  suggestion: string;
}

export interface QuickLintResult {
  filename: string;
  lineCount: number;
  findingCount: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  score: number;
  findings: QuickLintFinding[];
}

export function runQuickLint(filename: string, code: string): QuickLintResult {
  const lines = code.split(/\r?\n/);
  const findings: QuickLintFinding[] = [];

  lines.forEach((rawLine, index) => {
    const lineNum = index + 1;
    const trimmed = rawLine.trim();

    if (trimmed.includes('eval(')) {
      findings.push({
        ruleId: 'no-eval',
        severity: 'error',
        line: lineNum,
        message: 'Avoid using eval() because it introduces security and optimization risks.',
        suggestion: 'Replace eval() with JSON.parse() or a structured lookup map.',
      });
    }

    if (/:\s*any\b/.test(rawLine) || /\bas\s+any\b/.test(rawLine)) {
      findings.push({
        ruleId: 'no-explicit-any',
        severity: 'warning',
        line: lineNum,
        message: 'Explicit "any" type weakens static type safety.',
        suggestion: 'Use "unknown" with type narrowing or a concrete interface.',
      });
    }

    if (/console\.(log|debug)\(/.test(trimmed) && !trimmed.startsWith('//')) {
      findings.push({
        ruleId: 'no-console-debug',
        severity: 'info',
        line: lineNum,
        message: 'Debug console output left in source code.',
        suggestion: 'Remove debug logging or route through a structured logger.',
      });
    }

    if (/\/\/\s*(TODO|FIXME)\b/i.test(trimmed)) {
      findings.push({
        ruleId: 'todo-comment',
        severity: 'info',
        line: lineNum,
        message: 'Unresolved TODO/FIXME comment found.',
        suggestion: 'Track this item in your issue tracker or resolve it before release.',
      });
    }

    if (rawLine.length > 140) {
      findings.push({
        ruleId: 'max-line-length',
        severity: 'info',
        line: lineNum,
        message: `Line exceeds 140 characters (${rawLine.length} chars).`,
        suggestion: 'Wrap long expressions or extract helper variables.',
      });
    }

    if (/\bvar\s+[a-zA-Z_$]/.test(trimmed)) {
      findings.push({
        ruleId: 'no-var',
        severity: 'warning',
        line: lineNum,
        message: 'Use "let" or "const" instead of function-scoped "var".',
        suggestion: 'Replace "var" with "const" if not reassigned, otherwise "let".',
      });
    }

    if (/\bdebugger\b/.test(trimmed) && !trimmed.startsWith('//')) {
      findings.push({
        ruleId: 'no-debugger',
        severity: 'error',
        line: lineNum,
        message: 'Unexpected "debugger" statement left in code.',
        suggestion: 'Remove the debugger statement before committing.',
      });
    }

    if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(trimmed)) {
      findings.push({
        ruleId: 'no-empty-catch',
        severity: 'warning',
        line: lineNum,
        message: 'Empty catch block silently swallows errors.',
        suggestion: 'Log the error, rethrow it, or handle the failure explicitly.',
      });
    }
  });

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;
  const penalty = errorCount * 15 + warningCount * 5 + infoCount * 1;
  const score = Math.max(0, Math.min(100, 100 - penalty));

  return {
    filename,
    lineCount: lines.length,
    findingCount: findings.length,
    errorCount,
    warningCount,
    infoCount,
    score,
    findings,
  };
}
