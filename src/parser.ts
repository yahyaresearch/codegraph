import { createHash } from 'node:crypto';
import type { ParsedImportRef, ParsedSourceModule } from './types.ts';

/**
 * Strips string literals and comments before scanning branch keywords so words like
 * "if" or "catch" inside prose comments do not inflate cyclomatic complexity.
 */
function stripCommentsAndStrings(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

/**
 * Extracts static ESM imports, type-only imports, dynamic `import()` calls, and
 * CommonJS `require()` dependencies from TypeScript/JavaScript source text.
 */
export function extractImports(source: string): ParsedImportRef[] {
  const refs: ParsedImportRef[] = [];
  const seen = new Set<string>();

  const pushRef = (specifier: string, importKind: ParsedImportRef['importKind']) => {
    const key = `${importKind}:${specifier}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push({ specifier, importKind });
    }
  };

  // Match `import type ... from '...'`
  const typeImportRegex = /import\s+type\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(typeImportRegex)) {
    pushRef(match[1], 'TYPE_ONLY');
  }

  // Match standard `import ... from '...'` and side-effect `import '...'`
  const staticImportRegex = /^\s*import\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(staticImportRegex)) {
    pushRef(match[1], 'STATIC');
  }

  // Match `export ... from '...'` re-exports
  const reExportRegex = /^\s*export\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm;
  for (const match of source.matchAll(reExportRegex)) {
    const isType = /^\s*export\s+type\b/.test(match[0]);
    pushRef(match[1], isType ? 'TYPE_ONLY' : 'STATIC');
  }

  // Match dynamic `import('...')` and `require('...')`
  const dynamicRegex = /(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of source.matchAll(dynamicRegex)) {
    pushRef(match[1], 'DYNAMIC');
  }

  return refs;
}

/**
 * Computes McCabe-style cyclomatic complexity (`1 + branch_points`) over stripped
 * TypeScript/JavaScript code.
 */
export function estimateCyclomaticComplexity(source: string): number {
  const cleaned = stripCommentsAndStrings(source);
  const branchRegex = /\b(?:if|else\s+if|for|while|case|catch)\b|&&|\|\||\?\?|\?(?=[^:])/g;
  const matches = cleaned.match(branchRegex);
  return 1 + (matches ? matches.length : 0);
}

/**
 * Parses a source file into normalized structural, complexity, and import metrics.
 */
export function parseSourceModule(filePath: string, content: string): ParsedSourceModule {
  const lines = content.split(/\r?\n/);
  let logicalLoc = 0;
  let commentLines = 0;
  let blankLines = 0;
  let inBlockComment = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      blankLines += 1;
      continue;
    }

    if (inBlockComment) {
      commentLines += 1;
      if (trimmed.includes('*/')) {
        inBlockComment = false;
      }
      continue;
    }

    if (trimmed.startsWith('/*')) {
      commentLines += 1;
      if (!trimmed.includes('*/')) {
        inBlockComment = true;
      }
      continue;
    }

    if (trimmed.startsWith('//')) {
      commentLines += 1;
      continue;
    }

    logicalLoc += 1;
  }

  const contentSha256 = createHash('sha256').update(content).digest('hex');

  return {
    filePath: filePath.replace(/\\/g, '/'),
    logicalLoc,
    commentLines,
    blankLines,
    cyclomaticComplexity: estimateCyclomaticComplexity(content),
    imports: extractImports(content),
    contentSha256,
  };
}

