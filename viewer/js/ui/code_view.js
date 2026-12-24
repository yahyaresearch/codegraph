// Full syntax-aware code viewer with line numbers, gutter annotations, jump-to-line, and copy button.
import { escapeHtml, iconSvg } from '../core/utils.js';

function highlightLineTokens(rawLine) {
  const escaped = escapeHtml(rawLine);
  const trimmed = rawLine.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
    return `<span style="color:#94a3b8;font-style:italic;">${escaped}</span>`;
  }
  return escaped.replace(
    /\b(import|export|from|const|let|var|function|async|await|return|if|else|for|while|switch|case|break|class|interface|type|try|catch|finally|throw|new|def|fn|pub|struct|impl|package|SELECT|INSERT|UPDATE|DELETE)\b/g,
    '<span style="color:#c4b5fd;font-weight:600;">$1</span>',
  );
}

export function renderCodeView({
  content = '',
  filePath = '',
  highlightLine = null,
  annotations = { comments: [], secrets: [], risks: [] },
} = {}) {
  const lines = String(content || '').split(/\r?\n/);
  const secretLines = new Set((annotations.secrets || []).map((s) => Number(s.line)));
  const riskLines = new Set((annotations.risks || []).map((r) => Number(r.line)));
  const tagLines = new Set((annotations.comments || []).filter((c) => c.tag && c.tag !== 'none').map((c) => Number(c.line_start)));

  const markup = lines
    .slice(0, 2500)
    .map((lineText, idx) => {
      const ln = idx + 1;
      const isHi = highlightLine === ln;
      const hasSecret = secretLines.has(ln);
      const hasRisk = riskLines.has(ln);
      const hasTag = tagLines.has(ln);
      const bg = hasSecret
        ? 'rgba(220,38,38,0.22)'
        : hasRisk
          ? 'rgba(217,119,6,0.18)'
          : isHi
            ? 'rgba(139,92,246,0.24)'
            : 'transparent';
      const dot = hasSecret ? '#ef4444' : hasRisk ? '#f59e0b' : hasTag ? '#a78bfa' : 'transparent';

      return `<div id="cv-L${ln}" style="display:flex;align-items:flex-start;gap:8px;padding:0 12px;background:${bg};"><span style="width:8px;height:8px;margin-top:6px;border-radius:99px;background:${dot};flex-shrink:0;"></span><span style="width:44px;text-align:right;user-select:none;color:#64748b;flex-shrink:0;">${ln}</span><span style="white-space:pre;color:#f1f5f9;">${highlightLineTokens(lineText)}</span></div>`;
    })
    .join('');

  return `
    <div style="border-radius:12px;overflow:hidden;border:1px solid var(--border);background:#0f0820;">
      <div class="flex justify-between items-center" style="padding:8px 14px;background:#1b1035;color:#ede9fe;font-size:12.5px;">
        <code class="truncate">${escapeHtml(filePath)}</code>
        <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.2);padding:3px 10px;" data-cv-copy>${iconSvg('copy', 'icon icon-sm')}<span>Copy</span></button>
      </div>
      <div style="max-height:560px;overflow:auto;padding:10px 0;font-family:var(--font-mono);font-size:12.5px;line-height:1.55;">
        ${markup}
      </div>
    </div>
  `;
}

