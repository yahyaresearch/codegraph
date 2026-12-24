// Animated grade ring gauge (A-F, 0-100) using purple/lavender and status colors.
import { escapeHtml } from '../core/utils.js';

const GRADE_COLORS = {
  A: '#15803d',
  B: '#1d4ed8',
  C: '#b45309',
  D: '#dc2626',
  F: '#991b1b',
};

export function renderGradeGauge({ score = 0, grade = '-', label = 'Health Score', size = 148 } = {}) {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0));
  const r = 58;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;
  const color = GRADE_COLORS[grade] || '#7c3aed';

  return `
    <div style="display:inline-flex;flex-direction:column;align-items:center;gap:6px;">
      <div style="position:relative;width:${size}px;height:${size}px;">
        <svg viewBox="0 0 140 140" style="width:${size}px;height:${size}px;transform:rotate(-90deg);" role="img" aria-label="${escapeHtml(label)}: ${escapeHtml(String(clamped))} (${escapeHtml(grade)})">
          <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--lavender-100)" stroke-width="11"/>
          <circle cx="70" cy="70" r="${r}" fill="none" stroke="${escapeHtml(color)}" stroke-width="11" stroke-linecap="round"
            stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"/>
        </svg>
        <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;">
          <span style="font-size:2.1rem;font-weight:800;line-height:1;color:${escapeHtml(color)};">${escapeHtml(grade)}</span>
          <span class="small muted tabular">${escapeHtml(String(clamped.toFixed ? clamped.toFixed(1) : clamped))}/100</span>
        </div>
      </div>
      <span class="xs muted">${escapeHtml(label)}</span>
    </div>
  `;
}

