// Pure SVG donut chart using purple/lavender shades and accessible legend.
import { escapeHtml, formatNumber } from '../core/utils.js';

const PALETTE = ['#4c1d95', '#7c3aed', '#8b5cf6', '#a78bfa', '#c4b5fd', '#15803d', '#b45309', '#b91c1c'];

export function renderDonutChart(segments = [], { centerLabel = 'Total', emptyText = 'No data' } = {}) {
  const clean = (Array.isArray(segments) ? segments : []).filter((s) => Number(s.value) > 0);
  const total = clean.reduce((sum, s) => sum + Number(s.value), 0);

  if (clean.length === 0 || total <= 0) {
    return `<div class="muted small">${escapeHtml(emptyText)}</div>`;
  }

  const r = 52;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const arcs = clean
    .map((seg, i) => {
      const share = Number(seg.value) / total;
      const dash = share * circ;
      const color = seg.color || PALETTE[i % PALETTE.length];
      const arc = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${escapeHtml(color)}" stroke-width="18" stroke-dasharray="${dash.toFixed(2)} ${(circ - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"><title>${escapeHtml(seg.label)}: ${escapeHtml(formatNumber(seg.value))}</title></circle>`;
      offset += dash;
      return arc;
    })
    .join('');

  const legend = clean
    .slice(0, 8)
    .map((seg, i) => {
      const color = seg.color || PALETTE[i % PALETTE.length];
      return `
        <div class="flex items-center justify-between gap-2 small">
          <span class="flex items-center gap-2"><span style="width:10px;height:10px;border-radius:3px;background:${escapeHtml(color)};display:inline-block;"></span><span>${escapeHtml(seg.label)}</span></span>
          <strong class="tabular">${escapeHtml(formatNumber(seg.value))}</strong>
        </div>
      `;
    })
    .join('');

  return `
    <div class="flex items-center gap-4" style="flex-wrap:wrap;">
      <svg viewBox="0 0 140 140" style="width:140px;height:140px;transform:rotate(-90deg);flex-shrink:0;" role="img" aria-label="Donut chart">
        <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--lavender-100)" stroke-width="18"/>
        ${arcs}
        <g transform="rotate(90 70 70)">
          <text x="70" y="68" text-anchor="middle" font-size="18" font-weight="800" fill="var(--ink)">${escapeHtml(formatNumber(total))}</text>
          <text x="70" y="85" text-anchor="middle" font-size="10" fill="var(--muted)">${escapeHtml(centerLabel)}</text>
        </g>
      </svg>
      <div class="flex-col gap-2" style="flex:1;min-width:160px;">${legend}</div>
    </div>
  `;
}

