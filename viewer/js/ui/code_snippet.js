// Escaped code snippet viewer with line numbers, highlight line, and copy button.
import { escapeHtml, iconSvg } from '../core/utils.js';

export function renderCodeSnippet({ code = '', startLine = 1, highlightLine = null, filePath = '' } = {}) {
  const lines = String(code || '').split(/\r?\n/);
  const rows = lines
    .map((lineText, idx) => {
      const ln = startLine + idx;
      const isHi = highlightLine !== null && ln === highlightLine;
      return `<div style="display:flex;gap:12px;padding:1px 10px;background:${isHi ? 'rgba(139,92,246,0.18)' : 'transparent'};"><span style="width:38px;text-align:right;user-select:none;color:#94a3b8;">${ln}</span><span style="white-space:pre;color:#f1f5f9;">${escapeHtml(lineText)}</span></div>`;
    })
    .join('');

  return `
    <div style="border-radius:10px;overflow:hidden;border:1px solid var(--border);background:#110a24;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 12px;background:#1b1035;color:#ddd6fe;font-size:12px;">
        <code class="truncate">${escapeHtml(filePath || 'snippet')}</code>
        <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.1);color:#fff;border-color:rgba(255,255,255,0.2);padding:3px 8px;" data-copy-snippet>${iconSvg('copy', 'icon icon-sm')}<span>Copy</span></button>
      </div>
      <div style="padding:8px 0;overflow-x:auto;font-family:var(--font-mono);font-size:12.5px;line-height:1.5;">${rows}</div>
    </div>
  `;
}

export function bindSnippetCopy(container, text) {
  container.querySelectorAll('[data-copy-snippet]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        btn.innerHTML = `${iconSvg('check', 'icon icon-sm')}<span>Copied</span>`;
      } catch {
        // Ignore clipboard denial.
      }
    });
  });
}

