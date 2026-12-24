// Pure SVG weekday x hour commit heatmap (lavender to deep purple scale) and daily calendar grid.
import { escapeHtml } from '../core/utils.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SCALE = ['#f5f3ff', '#ede9fe', '#ddd6fe', '#c4b5fd', '#a78bfa', '#7c3aed', '#5b21b6'];

function colorFor(value, max) {
  if (!value || value <= 0 || max <= 0) return SCALE[0];
  const ratio = value / max;
  if (ratio <= 0.15) return SCALE[1];
  if (ratio <= 0.3) return SCALE[2];
  if (ratio <= 0.5) return SCALE[3];
  if (ratio <= 0.72) return SCALE[4];
  if (ratio <= 0.9) return SCALE[5];
  return SCALE[6];
}

export function renderWeekdayHourHeatmap(cells = [], { tzLabel = 'UTC' } = {}) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let maxVal = 0;
  for (const c of cells) {
    const w = Math.max(0, Math.min(6, Number(c.weekday ?? 0)));
    const h = Math.max(0, Math.min(23, Number(c.hour ?? 0)));
    const v = Number(c.commits ?? 0);
    grid[w][h] = v;
    if (v > maxVal) maxVal = v;
  }

  const cellSize = 22;
  const gap = 3;
  const padLeft = 40;
  const padTop = 22;
  const width = padLeft + 24 * (cellSize + gap) + 12;
  const height = padTop + 7 * (cellSize + gap) + 16;

  let rects = '';
  for (let h = 0; h < 24; h += 1) {
    if (h % 3 === 0) {
      const lx = padLeft + h * (cellSize + gap) + cellSize / 2;
      rects += `<text x="${lx}" y="13" text-anchor="middle" font-size="10" fill="var(--text-muted)">${String(h).padStart(2, '0')}</text>`;
    }
  }
  for (let w = 0; w < 7; w += 1) {
    const ly = padTop + w * (cellSize + gap) + cellSize / 2 + 3;
    rects += `<text x="${padLeft - 6}" y="${ly}" text-anchor="end" font-size="10" fill="var(--text-muted)">${WEEKDAYS[w]}</text>`;
    for (let h = 0; h < 24; h += 1) {
      const v = grid[w][h];
      const x = padLeft + h * (cellSize + gap);
      const y = padTop + w * (cellSize + gap);
      const fill = colorFor(v, maxVal);
      rects += `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="4" fill="${fill}" stroke="var(--border)" stroke-width="0.5"><title>${escapeHtml(`${WEEKDAYS[w]} ${String(h).padStart(2, '0')}:00 (${tzLabel}) — ${v} commit(s)`)}</title></rect>`;
    }
  }

  return `
    <div style="overflow-x:auto;">
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;min-width:520px;max-width:${width}px;height:auto;" role="img" aria-label="Weekday by hour commit heatmap">
        ${rects}
      </svg>
    </div>
  `;
}

export function renderDailyCalendarGrid(daily = [], { weeks = 52 } = {}) {
  const byDay = new Map();
  let maxVal = 0;
  for (const d of daily) {
    const day = String(d.day || '').slice(0, 10);
    const v = Number(d.commits || 0);
    byDay.set(day, v);
    if (v > maxVal) maxVal = v;
  }

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today.getTime() - (weeks * 7 - 1) * 86_400_000);
  // Align to Sunday.
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());

  const cell = 11;
  const gap = 3;
  const cols = weeks + 1;
  const width = cols * (cell + gap) + 12;
  const height = 7 * (cell + gap) + 12;
  let rects = '';

  const cursor = new Date(start.getTime());
  for (let col = 0; col < cols; col += 1) {
    for (let row = 0; row < 7; row += 1) {
      if (cursor <= today) {
        const key = cursor.toISOString().slice(0, 10);
        const v = byDay.get(key) || 0;
        const x = col * (cell + gap) + 4;
        const y = row * (cell + gap) + 4;
        rects += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${colorFor(v, maxVal)}"><title>${escapeHtml(`${key}: ${v} commit(s)`)}</title></rect>`;
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  return `
    <div style="overflow-x:auto;">
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;min-width:560px;height:auto;" role="img" aria-label="Daily commit activity calendar">
        ${rects}
      </svg>
    </div>
  `;
}

