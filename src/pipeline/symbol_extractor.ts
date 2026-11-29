import type {
  CallKind,
  CallReference,
  ModuleSymbolExtraction,
  SymbolDefinition,
} from '../types.ts';

const CONTROL_FLOW_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'catch', 'finally',
  'return', 'throw', 'typeof', 'instanceof', 'await', 'async', 'import',
  'export', 'from', 'function', 'class', 'interface', 'type', 'const', 'let',
  'var', 'new', 'delete', 'void', 'yield', 'super', 'constructor', 'get', 'set',
]);

/**
 * Replaces comments and string literals with spaces while preserving newline counts
 * so regex and brace scanners preserve exact 1-based line numbers.
 */
export function maskCommentsAndStringsPreserveLines(source: string): string {
  const chars = source.split('');
  const len = chars.length;
  let i = 0;

  while (i < len) {
    const ch = chars[i];
    const next = i + 1 < len ? chars[i + 1] : '';

    if (ch === '/' && next === '/') {
      while (i < len && chars[i] !== '\n') { chars[i] = ' '; i += 1; }
      continue;
    }

    if (ch === '/' && next === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < len) {
        if (chars[i] === '*' && i + 1 < len && chars[i + 1] === '/') {
          chars[i] = ' ';
          chars[i + 1] = ' ';
          i += 2;
          break;
        }
        if (chars[i] !== '\n') chars[i] = ' ';
        i += 1;
      }
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      chars[i] = ' ';
      i += 1;
      while (i < len) {
        if (chars[i] === '\\') {
          if (chars[i] !== '\n') chars[i] = ' ';
          i += 1;
          if (i < len && chars[i] !== '\n') chars[i] = ' ';
          i += 1;
          continue;
        }
        if (chars[i] === quote) { chars[i] = ' '; i += 1; break; }
        if (chars[i] !== '\n') chars[i] = ' ';
        i += 1;
      }
      continue;
    }

    i += 1;
  }

  return chars.join('');
}

/**
 * Splits a raw parameter list at top-level commas while ignoring commas inside
 * generic type parameters, destructuring patterns, or nested parentheses.
 */
export function parseParameterList(rawParams: string): string[] {
  const trimmed = rawParams.trim();
  if (!trimmed) return [];

  const params: string[] = [];
  let current = '';
  let paren = 0;
  let angle = 0;
  let brace = 0;
  let bracket = 0;
  let activeQuote: string | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    const prev = i > 0 ? trimmed[i - 1] : '';

    if (activeQuote) {
      current += ch;
      if (ch === activeQuote && prev !== '\\') activeQuote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') { activeQuote = ch; current += ch; continue; }
    if (ch === '(') paren += 1;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '<') angle += 1;
    else if (ch === '>' && prev !== '=') angle = Math.max(0, angle - 1);
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);

    if (ch === ',' && paren === 0 && angle === 0 && brace === 0 && bracket === 0) {
      const cleaned = extractParamName(current);
      if (cleaned) params.push(cleaned);
      current = '';
      continue;
    }
    current += ch;
  }

  const tail = extractParamName(current);
  if (tail) params.push(tail);
  return params;
}

function extractParamName(rawParam: string): string {
  const cleaned = rawParam.trim().replace(/^(?:public|private|protected|readonly|override)\s+/g, '').replace(/^\.\.\./, '');
  if (!cleaned) return '';
  const beforeDefault = splitTopLevelChar(cleaned, '=')[0].trim();
  const beforeType = splitTopLevelChar(beforeDefault, ':')[0].replace(/\?$/, '').trim();
  return beforeType || cleaned.slice(0, 32);
}

function splitTopLevelChar(input: string, target: string): [string, string] {
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);
    else if (ch === target && depth === 0) return [input.slice(0, i), input.slice(i + 1)];
  }
  return [input, ''];
}

function hasPrecedingJsdoc(rawLines: string[], declarationLineIdx: number): boolean {
  let idx = declarationLineIdx - 1;
  while (idx >= 0) {
    const trimmed = rawLines[idx].trim();
    if (trimmed === '' || trimmed.startsWith('@')) { idx -= 1; continue; }
    if (trimmed.endsWith('*/')) {
      for (let scan = idx; scan >= 0; scan -= 1) {
        const lineText = rawLines[scan].trim();
        if (lineText.startsWith('/**')) return true;
        if (lineText.startsWith('/*')) return false;
      }
    }
    return false;
  }
  return false;
}

function findBlockEndLine(maskedLines: string[], startLineIdx: number): number {
  let braceDepth = 0;
  let seenOpenBrace = false;

  for (let idx = startLineIdx; idx < maskedLines.length; idx += 1) {
    const line = maskedLines[idx];
    for (let c = 0; c < line.length; c += 1) {
      if (line[c] === '{') { braceDepth += 1; seenOpenBrace = true; }
      else if (line[c] === '}') {
        braceDepth -= 1;
        if (seenOpenBrace && braceDepth <= 0) return idx + 1;
      }
    }
    if (!seenOpenBrace && line.trim().endsWith(';')) return idx + 1;
  }
  return startLineIdx + 1;
}

function extractBalancedParens(text: string, openParenIdx: number): string {
  let depth = 0;
  let content = '';
  for (let i = openParenIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') { if (depth > 0) content += ch; depth += 1; }
    else if (ch === ')') { depth -= 1; if (depth === 0) return content; content += ch; }
    else if (depth > 0) content += ch;
  }
  return content;
}

function gatherSignatureSlice(lines: string[], startIdx: number, maxLines: number = 5): string {
  const collected: string[] = [];
  for (let i = startIdx; i < Math.min(lines.length, startIdx + maxLines); i += 1) {
    collected.push(lines[i].trim());
    if (lines[i].includes('{') || lines[i].includes('=>') || lines[i].includes(';')) break;
  }
  return collected.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Extracts classes, interfaces, type aliases, functions, arrow-function exports,
 * class/interface methods, and call-site references from a TS/JS module.
 */
export function extractModuleSymbolsAndCalls(filePath: string, source: string): ModuleSymbolExtraction {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const rawLines = source.split(/\r?\n/);
  const maskedLines = maskCommentsAndStringsPreserveLines(source).split(/\r?\n/);

  const symbols: SymbolDefinition[] = [];
  const seenKeys = new Set<string>();
  const containerStack: Array<{ name: string; kind: 'class' | 'interface'; endLine: number }> = [];

  const pushSymbol = (sym: SymbolDefinition) => {
    const key = `${sym.symbolKind}:${sym.parentSymbol ?? ''}:${sym.symbolName}:${sym.lineNumber}`;
    if (!seenKeys.has(key)) { seenKeys.add(key); symbols.push(sym); }
  };

  let braceDepth = 0;
  for (let lineIdx = 0; lineIdx < maskedLines.length; lineIdx += 1) {
    const lineNumber = lineIdx + 1;
    while (containerStack.length > 0 && lineNumber > containerStack[containerStack.length - 1].endLine) {
      containerStack.pop();
    }

    const maskedLine = maskedLines[lineIdx];
    const trimmed = maskedLine.trim();

    if (trimmed.length > 0) {
      const classMatch = /^(export\s+)?(default\s+)?(abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(trimmed);
      if (classMatch && braceDepth === 0) {
        const endLine = findBlockEndLine(maskedLines, lineIdx);
        pushSymbol({
          filePath: normalizedPath, symbolName: classMatch[4], symbolKind: 'class', parentSymbol: null,
          isExported: Boolean(classMatch[1]), hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
          lineNumber, endLineNumber: endLine, paramCount: 0, paramNames: [],
          signatureText: gatherSignatureSlice(rawLines, lineIdx, 2),
        });
        containerStack.push({ name: classMatch[4], kind: 'class', endLine });
      }

      const ifaceMatch = /^(export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(trimmed);
      if (ifaceMatch && braceDepth === 0) {
        const endLine = findBlockEndLine(maskedLines, lineIdx);
        pushSymbol({
          filePath: normalizedPath, symbolName: ifaceMatch[2], symbolKind: 'interface', parentSymbol: null,
          isExported: Boolean(ifaceMatch[1]), hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
          lineNumber, endLineNumber: endLine, paramCount: 0, paramNames: [],
          signatureText: gatherSignatureSlice(rawLines, lineIdx, 2),
        });
        containerStack.push({ name: ifaceMatch[2], kind: 'interface', endLine });
      }

      const typeMatch = /^(export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=/.exec(trimmed);
      if (typeMatch && braceDepth === 0) {
        pushSymbol({
          filePath: normalizedPath, symbolName: typeMatch[2], symbolKind: 'type', parentSymbol: null,
          isExported: Boolean(typeMatch[1]), hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
          lineNumber, endLineNumber: findBlockEndLine(maskedLines, lineIdx), paramCount: 0, paramNames: [],
          signatureText: gatherSignatureSlice(rawLines, lineIdx, 2),
        });
      }

      const fnMatch = /^(export\s+)?(default\s+)?(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
      if (fnMatch && braceDepth === 0) {
        const sigSlice = gatherSignatureSlice(maskedLines, lineIdx, 6);
        const openIdx = sigSlice.indexOf('(');
        const paramNames = openIdx >= 0 ? parseParameterList(extractBalancedParens(sigSlice, openIdx)) : [];
        pushSymbol({
          filePath: normalizedPath, symbolName: fnMatch[4], symbolKind: 'function', parentSymbol: null,
          isExported: Boolean(fnMatch[1]), hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
          lineNumber, endLineNumber: findBlockEndLine(maskedLines, lineIdx),
          paramCount: paramNames.length, paramNames, signatureText: gatherSignatureSlice(rawLines, lineIdx, 4),
        });
      }

      const constArrowMatch = /^(export\s+)?const\s+([A-Za-z_$][\w$]*)(?:\s*:[^=]+)?\s*=\s*(async\s+)?(?:<[^>]*>\s*)?\(/.exec(trimmed);
      if (constArrowMatch && braceDepth === 0) {
        const sigSlice = gatherSignatureSlice(maskedLines, lineIdx, 5);
        if (sigSlice.includes('=>')) {
          const openIdx = sigSlice.indexOf('(', sigSlice.indexOf('='));
          const paramNames = openIdx >= 0 ? parseParameterList(extractBalancedParens(sigSlice, openIdx)) : [];
          pushSymbol({
            filePath: normalizedPath, symbolName: constArrowMatch[2], symbolKind: 'function', parentSymbol: null,
            isExported: Boolean(constArrowMatch[1]), hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
            lineNumber, endLineNumber: findBlockEndLine(maskedLines, lineIdx),
            paramCount: paramNames.length, paramNames, signatureText: gatherSignatureSlice(rawLines, lineIdx, 3),
          });
        }
      } else if (/^export\s+const\s+([A-Za-z_$][\w$]*)\b/.test(trimmed) && braceDepth === 0) {
        const constExport = /^export\s+const\s+([A-Za-z_$][\w$]*)\b/.exec(trimmed);
        if (constExport) {
          pushSymbol({
            filePath: normalizedPath, symbolName: constExport[1], symbolKind: 'const', parentSymbol: null,
            isExported: true, hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
            lineNumber, endLineNumber: findBlockEndLine(maskedLines, lineIdx), paramCount: 0, paramNames: [],
            signatureText: gatherSignatureSlice(rawLines, lineIdx, 2),
          });
        }
      }

      const activeContainer = containerStack[containerStack.length - 1];
      if (activeContainer && braceDepth === 1) {
        const methodMatch = /^(?:(?:public|private|protected|static|readonly|async|override|abstract)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/.exec(trimmed);
        if (methodMatch && !CONTROL_FLOW_KEYWORDS.has(methodMatch[1])) {
          const sigSlice = gatherSignatureSlice(maskedLines, lineIdx, 4);
          const openIdx = sigSlice.indexOf('(');
          const paramNames = openIdx >= 0 ? parseParameterList(extractBalancedParens(sigSlice, openIdx)) : [];
          pushSymbol({
            filePath: normalizedPath, symbolName: methodMatch[1], symbolKind: 'method',
            parentSymbol: activeContainer.name, isExported: false, hasJsdoc: hasPrecedingJsdoc(rawLines, lineIdx),
            lineNumber,
            endLineNumber: activeContainer.kind === 'interface' ? lineNumber : findBlockEndLine(maskedLines, lineIdx),
            paramCount: paramNames.length, paramNames, signatureText: gatherSignatureSlice(rawLines, lineIdx, 3),
          });
        }
      }
    }

    for (let c = 0; c < maskedLine.length; c += 1) {
      if (maskedLine[c] === '{') braceDepth += 1;
      else if (maskedLine[c] === '}') braceDepth = Math.max(0, braceDepth - 1);
    }
  }

  return { filePath: normalizedPath, symbols, calls: extractCallReferences(normalizedPath, maskedLines, symbols) };
}

function findEnclosingSymbol(symbols: SymbolDefinition[], lineNumber: number): string | null {
  let best: SymbolDefinition | null = null;
  for (const sym of symbols) {
    if (sym.symbolKind === 'type' || sym.symbolKind === 'interface' || sym.symbolKind === 'const') continue;
    if (lineNumber >= sym.lineNumber && lineNumber <= sym.endLineNumber && (!best || sym.lineNumber >= best.lineNumber)) {
      best = sym;
    }
  }
  return best ? (best.parentSymbol ? `${best.parentSymbol}.${best.symbolName}` : best.symbolName) : null;
}

function extractCallReferences(filePath: string, maskedLines: string[], symbols: SymbolDefinition[]): CallReference[] {
  const calls: CallReference[] = [];
  const seen = new Set<string>();
  const callRegex = /(?:(new)\s+|(\.)\s*)?([A-Za-z_$][\w$]*)\s*\(/g;

  for (let i = 0; i < maskedLines.length; i += 1) {
    const lineNumber = i + 1;
    const trimmed = maskedLines[i].trim();
    if (!trimmed || trimmed.startsWith('function ') || trimmed.startsWith('export function ')) continue;

    for (const match of maskedLines[i].matchAll(callRegex)) {
      const isNew = Boolean(match[1]);
      const calleeName = match[3];
      if (CONTROL_FLOW_KEYWORDS.has(calleeName)) continue;

      const isDecl = symbols.some(
        (s) => s.lineNumber === lineNumber && s.symbolName === calleeName && (s.symbolKind === 'function' || s.symbolKind === 'method'),
      );
      if (isDecl && !isNew) continue;

      const callKind: CallKind = isNew ? 'CONSTRUCT' : match[2] ? 'METHOD_CALL' : 'CALL';
      const dedupeKey = `${lineNumber}:${callKind}:${calleeName}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        calls.push({
          sourcePath: filePath,
          callerSymbol: findEnclosingSymbol(symbols, lineNumber),
          calleeName,
          targetPath: null,
          lineNumber,
          callKind,
        });
      }
    }
  }
  return calls;
}

/** Resolves extracted call references against exported symbol definitions across analyzed files. */
export function resolveCrossFileCallTargets(calls: CallReference[], symbols: SymbolDefinition[]): CallReference[] {
  const exportedByName = new Map<string, string[]>();
  for (const sym of symbols) {
    if (!sym.isExported) continue;
    const list = exportedByName.get(sym.symbolName) ?? [];
    if (!list.includes(sym.filePath)) list.push(sym.filePath);
    exportedByName.set(sym.symbolName, list);
  }
  return calls.map((call) => {
    const candidates = exportedByName.get(call.calleeName);
    if (!candidates || candidates.length === 0) return call;
    return { ...call, targetPath: candidates.find((p) => p !== call.sourcePath) ?? candidates[0] };
  });
}
