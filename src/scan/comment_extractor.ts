import type { LanguageSpec } from './language_detect.ts';
import { classifyCommentTag, isLicenseHeader, looksLikeCommentedOutCode, type CommentTag, type TagPriority } from './tag_classifier.ts';

export type CommentKind = 'line' | 'block' | 'doc' | 'license' | 'commented_code';

export interface ExtractedComment {
  lineStart: number;
  lineEnd: number;
  kind: CommentKind;
  tag: CommentTag;
  priority: TagPriority;
  text: string;
  authorHint: string;
}

export interface FileCommentStats {
  totalLines: number;
  blankLines: number;
  commentLines: number;
  commentDensityPct: number;
  comments: ExtractedComment[];
}

function finalizeComment(
  lineStart: number,
  lineEnd: number,
  rawText: string,
  baseKind: 'line' | 'block' | 'doc',
): ExtractedComment {
  const cleaned = rawText
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*+\s?/, '').trimEnd())
    .join('\n')
    .trim();

  let kind: CommentKind = baseKind;
  if (isLicenseHeader(cleaned, lineStart)) {
    kind = 'license';
  } else if (looksLikeCommentedOutCode(cleaned)) {
    kind = 'commented_code';
  }

  const tagged = classifyCommentTag(cleaned);
  return {
    lineStart,
    lineEnd,
    kind,
    tag: tagged.tag,
    priority: tagged.priority,
    text: cleaned.slice(0, 600),
    authorHint: tagged.owner,
  };
}

function matchBlockStart(src: string, idx: number, blocks: Array<[string, string]>): [string, string] | null {
  for (const pair of blocks) {
    if (src.startsWith(pair[0], idx)) return pair;
  }
  return null;
}

function matchLineStart(src: string, idx: number, lineMarkers: string[]): string | null {
  for (const m of lineMarkers) {
    if (m === 'REM') {
      if (src.startsWith('REM ', idx) || src.startsWith('rem ', idx)) return m;
      continue;
    }
    if (src.startsWith(m, idx)) {
      // Avoid treating URL schemes like https:// or C++ doc edge cases wrongly.
      if (m === '//' && idx > 0 && src[idx - 1] === ':') continue;
      return m;
    }
  }
  return null;
}

/**
 * State-machine comment extractor that skips string literals, template literals,
 * and escaped characters so comment markers inside strings are never misclassified.
 */
export function extractCommentsFromSource(source: string, lang: LanguageSpec): FileCommentStats {
  const rawLines = source.length === 0 ? [] : source.split(/\r?\n/);
  const totalLines = rawLines.length;
  let blankLines = 0;
  for (const line of rawLines) {
    if (line.trim().length === 0) blankLines += 1;
  }

  if (lang.lineComments.length === 0 && lang.blockComments.length === 0) {
    return { totalLines, blankLines, commentLines: 0, commentDensityPct: 0, comments: [] };
  }

  const comments: ExtractedComment[] = [];
  const commentLineNumbers = new Set<number>();

  let i = 0;
  let line = 1;
  let state: 'code' | 'single' | 'double' | 'template' | 'line_comment' | 'block_comment' = 'code';
  let activeBlock: [string, string] | null = null;
  let blockDepth = 0;
  let commentStartLine = 1;
  let commentBuf = '';
  let commentBaseKind: 'line' | 'block' | 'doc' = 'line';
  const len = source.length;
  const isPython = lang.id === 'python';

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1] ?? '';

    if (state === 'code') {
      // Check block comments first (so Python triple-quotes and /* win over quotes or //).
      const block = matchBlockStart(source, i, lang.blockComments);
      if (block) {
        state = 'block_comment';
        activeBlock = block;
        blockDepth = 1;
        commentStartLine = line;
        commentBuf = '';
        const afterOpen = source.slice(i + block[0].length, i + block[0].length + 2);
        commentBaseKind =
          block[0] === '"""' || block[0] === "'''" || (block[0] === '/*' && (afterOpen.startsWith('*') || afterOpen.startsWith('!')))
            ? 'doc'
            : 'block';
        i += block[0].length;
        continue;
      }

      const lm = matchLineStart(source, i, lang.lineComments);
      if (lm) {
        state = 'line_comment';
        commentStartLine = line;
        commentBuf = '';
        const nextChar = source[i + lm.length] ?? '';
        commentBaseKind = (lm === '//' && (nextChar === '/' || nextChar === '!')) ? 'doc' : 'line';
        i += lm.length;
        continue;
      }

      if (ch === "'" && !isPython) { state = 'single'; i += 1; continue; }
      if (ch === '"' && !isPython) { state = 'double'; i += 1; continue; }
      if (ch === '`' && (lang.id === 'javascript' || lang.id === 'typescript' || lang.id === 'tsx' || lang.id === 'jsx' || lang.id === 'go')) {
        state = 'template';
        i += 1;
        continue;
      }
      if (isPython && ch === "'") { state = 'single'; i += 1; continue; }
      if (isPython && ch === '"') { state = 'double'; i += 1; continue; }

      if (ch === '\n') line += 1;
      i += 1;
      continue;
    }

    if (state === 'single') {
      if (ch === '\\') { i += next === '\n' ? 2 : 2; if (next === '\n') line += 1; continue; }
      if (ch === '\n') { line += 1; if (isPython) state = 'code'; }
      else if (ch === "'") { state = 'code'; }
      i += 1;
      continue;
    }

    if (state === 'double') {
      if (ch === '\\') { i += 2; if (next === '\n') line += 1; continue; }
      if (ch === '\n') { line += 1; if (isPython) state = 'code'; }
      else if (ch === '"') { state = 'code'; }
      i += 1;
      continue;
    }

    if (state === 'template') {
      if (ch === '\\') { i += 2; if (next === '\n') line += 1; continue; }
      if (ch === '\n') line += 1;
      else if (ch === '`') state = 'code';
      i += 1;
      continue;
    }

    if (state === 'line_comment') {
      if (ch === '\n') {
        commentLineNumbers.add(commentStartLine);
        if (commentBuf.trim().length > 0) {
          comments.push(finalizeComment(commentStartLine, commentStartLine, commentBuf, commentBaseKind));
        }
        line += 1;
        state = 'code';
        commentBuf = '';
        i += 1;
        continue;
      }
      commentBuf += ch;
      i += 1;
      continue;
    }

    if (state === 'block_comment' && activeBlock) {
      const [openTok, closeTok] = activeBlock;
      if (lang.nestedBlocks && openTok !== closeTok && source.startsWith(openTok, i)) {
        blockDepth += 1;
        commentBuf += openTok;
        i += openTok.length;
        continue;
      }
      if (source.startsWith(closeTok, i)) {
        blockDepth -= 1;
        if (blockDepth <= 0) {
          for (let ln = commentStartLine; ln <= line; ln += 1) {
            commentLineNumbers.add(ln);
          }
          if (commentBuf.trim().length > 0) {
            comments.push(finalizeComment(commentStartLine, line, commentBuf, commentBaseKind));
          }
          state = 'code';
          activeBlock = null;
          commentBuf = '';
        } else {
          commentBuf += closeTok;
        }
        i += closeTok.length;
        continue;
      }
      if (ch === '\n') line += 1;
      commentBuf += ch;
      i += 1;
    }
  }

  if (state === 'line_comment' && commentBuf.trim().length > 0) {
    commentLineNumbers.add(commentStartLine);
    comments.push(finalizeComment(commentStartLine, commentStartLine, commentBuf, commentBaseKind));
  }

  const commentLines = commentLineNumbers.size;
  const codeLines = Math.max(0, totalLines - blankLines);
  const commentDensityPct = codeLines > 0 ? Number(((commentLines / codeLines) * 100).toFixed(2)) : 0;

  return { totalLines, blankLines, commentLines, commentDensityPct, comments };
}

