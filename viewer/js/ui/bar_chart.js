// Pure SVG horizontal bar chart using purple/lavender gradient fills.
import { escapeHtml, formatNumber } from '../core/utils.js';

export function renderBarChart(items = [], { emptyText = 'No data available', maxBars = 8 } = {}) {
  const clean = (Array.isArray(items) ? items : [])
    .filter((i) => Number(i.value) > 0)
    .sort((a, b) => Number(b.value) - Number(a.value))
    .slice(0, maxBars);

  if (clean.length === 0) {
    return `<div class="muted small">${escapeHtml(emptyText)}</div>`;
  }

  const maxVal = Math.max(...clean.map((i) => Number(i.value)), 1);
  const rowHeight = 32;
  const height = clean.length * rowHeight + 8;

  const bars = clean
    .map((item, idx) => {
      const y = idx * rowHeight + 6;
      const pct = Math.max(2, Math.round((Number(item.value) / maxVal) * 100));
      const label = escapeHtml(String(item.label || ''));
      const valText = escapeHtml(item.displayValue ?? formatNumber(item.value));
      return `
        <g>
          <text x="0" y="${y + 15}" font-size="12" fill="var(--ink)">${label}</text>
          <rect x="130" y="${y + 4}" width="260" height="14" rx="7" fill="var(--lavender-100)"/>
          <rect x="130" y="${y + 4}" width="${Math.round((pct / 100) * 260)}" height="14" rx="7" fill="url(#cg-bar-grad)">
            <title>${label}: ${valText}</title>
          </rect>
          <text x="402" y="${y + 15}" font-size="12" fill="var(--muted)" font-variant-numeric="tabular-nums">${valText}</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 470 ${height}" style="width:100%;height:auto;" role="img" aria-label="Bar chart">
      <defs>
        <linearGradient id="cg-bar-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#4c1d95"/>
          <stop offset="100%" stop-color="#a78bfa"/>
        </linearGradient>
      </defs>
      ${bars}
    </svg>
  `;
}

