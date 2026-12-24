// Pure SVG treemap (squarified strip approximation) sized by LOC and colored by grade.
import { escapeHtml, formatNumber } from '../core/utils.js';

const GRADE_FILL = {
  A: '#bbf7d0',
  B: '#ddd6fe',
  C: '#fde68a',
  D: '#fecaca',
  F: '#fca5a5',
};

const GRADE_STROKE = {
  A: '#15803d',
  B: '#7c3aed',
  C: '#b45309',
  D: '#dc2626',
  F: '#991b1b',
};

export function renderTreemap(files = [], { width = 760, height = 280, maxItems = 40 } = {}) {
  const items = (Array.isArray(files) ? files : [])
    .filter((f) => Number(f.loc || f.lines || 0) > 0)
    .sort((a, b) => Number(b.loc || b.lines || 0) - Number(a.loc || a.lines || 0))
    .slice(0, maxItems);

  if (items.length === 0) {
    return `<div class="muted small">No modules available for treemap visualization.</div>`;
  }

  const total = items.reduce((s, f) => s + Number(f.loc || f.lines || 1), 0);
  const rects = [];
  let x = 0;
  let y = 0;
  let remW = width;
  let remH = height;
  let remainingTotal = total;

  let i = 0;
  while (i < items.length) {
    const horizontal = remW >= remH;
    const targetSum = remainingTotal * 0.35;
    let stripSum = 0;
    const strip = [];
    while (i < items.length && (strip.length === 0 || stripSum < targetSum)) {
      const val = Number(items[i].loc || items[i].lines || 1);
      strip.push({ item: items[i], val });
      stripSum += val;
      i += 1;
    }

    const ratio = remainingTotal > 0 ? stripSum / remainingTotal : 1;
    if (horizontal) {
      const stripW = Math.max(20, remW * ratio);
      let cy = y;
      for (const s of strip) {
        const h = stripSum > 0 ? (s.val / stripSum) * remH : remH;
        rects.push({ x, y: cy, w: Math.max(2, stripW - 2), h: Math.max(2, h - 2), item: s.item, val: s.val });
        cy += h;
      }
      x += stripW;
      remW = Math.max(0, remW - stripW);
    } else {
      const stripH = Math.max(20, remH * ratio);
      let cx = x;
      for (const s of strip) {
        const w = stripSum > 0 ? (s.val / stripSum) * remW : remW;
        rects.push({ x: cx, y, w: Math.max(2, w - 2), h: Math.max(2, stripH - 2), item: s.item, val: s.val });
        cx += w;
      }
      y += stripH;
      remH = Math.max(0, remH - stripH);
    }
    remainingTotal -= stripSum;
  }

  const cells = rects
    .map((r) => {
      const grade = r.item.grade || 'B';
      const fill = GRADE_FILL[grade] || '#ede9fe';
      const stroke = GRADE_STROKE[grade] || '#7c3aed';
      const name = String(r.item.path || '').split('/').pop();
      const showLabel = r.w > 64 && r.h > 28;
      return `
        <g data-tm-path="${escapeHtml(r.item.path || '')}" style="cursor:pointer;">
          <rect x="${r.x.toFixed(1)}" y="${r.y.toFixed(1)}" width="${r.w.toFixed(1)}" height="${r.h.toFixed(1)}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="1">
            <title>${escapeHtml(r.item.path || '')} (${formatNumber(r.val)} lines, grade ${escapeHtml(grade)})</title>
          </rect>
          ${showLabel ? `<text x="${(r.x + 6).toFixed(1)}" y="${(r.y + 16).toFixed(1)}" font-size="11" font-weight="600" fill="#1b0b3a">${escapeHtml(name.slice(0, Math.floor(r.w / 7)))}</text>` : ''}
        </g>
      `;
    })
    .join('');

  return `<svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;border-radius:10px;background:var(--surface-alt);" role="img" aria-label="Module health treemap">${cells}</svg>`;
}

