// Pure SVG smooth area/line chart with purple gradient fill and tooltips.
import { escapeHtml } from '../core/utils.js';

export function renderLineChart(points = [], { height = 190, color = '#7c3aed', emptyText = 'No series data available.', valueLabel = 'Commits' } = {}) {
  if (!points || points.length === 0) {
    return `<p class="small muted">${escapeHtml(emptyText)}</p>`;
  }

  const width = 680;
  const padL = 38;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const maxVal = Math.max(1, ...points.map((p) => Number(p.value || 0)));

  const coords = points.map((p, i) => {
    const x = points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
    const y = padT + innerH - (Number(p.value || 0) / maxVal) * innerH;
    return { x, y, label: String(p.label ?? ''), value: Number(p.value || 0) };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const gradId = `cgAreaGrad_${Math.floor(Math.random() * 99999)}`;
  const gridLines = [0, 0.5, 1]
    .map((f) => {
      const gy = padT + innerH - f * innerH;
      const gv = Math.round(f * maxVal);
      return `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${width - padR}" y2="${gy.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3,3"/>`
        + `<text x="${padL - 6}" y="${(gy + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--text-muted)">${gv}</text>`;
    })
    .join('');

  const step = Math.max(1, Math.ceil(coords.length / 7));
  const xLabels = coords
    .filter((_, i) => i % step === 0 || i === coords.length - 1)
    .map((c) => `<text x="${c.x.toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtml(c.label)}</text>`)
    .join('');

  const dots = coords
    .map(
      (c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.2" fill="#fff" stroke="${escapeHtml(color)}" stroke-width="2"><title>${escapeHtml(`${c.label}: ${c.value} ${valueLabel}`)}</title></circle>`,
    )
    .join('');

  return `
    <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:${height}px;display:block;" role="img" aria-label="Trend line chart">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${escapeHtml(color)}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${escapeHtml(color)}" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#${gradId})"/>
      <path d="${linePath}" fill="none" stroke="${escapeHtml(color)}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      ${dots}
      ${xLabels}
    </svg>
  `;
}

