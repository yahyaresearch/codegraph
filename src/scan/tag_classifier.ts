export type CommentTag = 'TODO' | 'FIXME' | 'HACK' | 'XXX' | 'BUG' | 'NOTE' | 'OPTIMIZE' | 'DEPRECATED' | 'none';
export type TagPriority = 'low' | 'medium' | 'high' | 'critical';

export interface ClassifiedTag {
  tag: CommentTag;
  owner: string;
  priority: TagPriority;
}

const TAG_RE = /\b(TODO|FIXME|HACK|XXX|BUG|NOTE|OPTIMIZE|DEPRECATED)\b(?:\s*\(\s*([^)]+?)\s*\))?\s*:?/i;
const CRITICAL_RE = /\b(security|vuln|cve|exploit|auth\s*bypass|sql\s*injection|data\s*loss|leak|secret|urgent|critical|blocker|crash)\b/i;
const HIGH_RE = /\b(remove\s+before\s+release|production|prod|hotfix|broken|race\s*condition|deadlock|memory\s*leak|important|asap|must\s+fix)\b/i;
const MEDIUM_RE = /\b(refactor|cleanup|workaround|temporary|temp|slow|perf|performance|edge\s*case|validate|missing\s+test)\b/i;

export function classifyCommentTag(text: string): ClassifiedTag {
  const match = TAG_RE.exec(text);
  if (!match) {
    return { tag: 'none', owner: '', priority: 'low' };
  }

  const tag = match[1].toUpperCase() as CommentTag;
  const owner = (match[2] ?? '').trim().slice(0, 60);

  let priority: TagPriority = 'low';
  if (CRITICAL_RE.test(text)) {
    priority = 'critical';
  } else if (HIGH_RE.test(text) || tag === 'BUG') {
    priority = 'high';
  } else if (MEDIUM_RE.test(text) || tag === 'FIXME' || tag === 'HACK' || tag === 'XXX' || tag === 'DEPRECATED') {
    priority = 'medium';
  }

  return { tag, owner, priority };
}

export function looksLikeCommentedOutCode(rawText: string): boolean {
  const text = rawText.trim();
  if (text.length < 10) return false;
  if (/^(TODO|FIXME|HACK|NOTE|BUG|XXX|OPTIMIZE|DEPRECATED|Copyright|License|SPDX)/i.test(text)) {
    return false;
  }

  let signals = 0;
  if (/[;{}]\s*$/m.test(text)) signals += 1;
  if (/\b(const|let|var|function|return|import|export|class|def|public|private|if|for|while|switch|try|catch)\b\s*[\w({]/.test(text)) signals += 1;
  if (/=>|===|!==|\+\+|&&|\|\|/.test(text)) signals += 1;
  if (/\w+\s*\([^)\n]*\)\s*[;{]/.test(text)) signals += 1;
  if (/^\s*(console\.log|print\(|logger\.)/m.test(text)) signals += 1;
  if (/\w+\s*=\s*[^=]/.test(text)) signals += 1;

  return signals >= 2;
}

export function isLicenseHeader(text: string, lineStart: number): boolean {
  if (lineStart > 10) return false;
  return /\b(copyright|spdx-license-identifier|mit license|apache license|gnu general public|all rights reserved|bsd license|permission is hereby granted)\b/i.test(text);
}

