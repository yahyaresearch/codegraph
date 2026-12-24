// Side-by-side comparison matrix with best/worst highlighting.
import { escapeHtml } from '../core/utils.js';

export function renderMatrixTable(matrix) {
  if (!matrix || !Array.isArray(matrix.scans) || matrix.scans.length === 0) {
    return '<p class="small muted">Select or finish at least two scans to compare side by side.</p>';
  }

  const headCols = matrix.scans
    .map((s) => `<th class="num" style="min-width:120px;"><div>${escapeHtml(s.title)}</div><div class="xs muted">#${escapeHtml(String(s.rank))} &middot; ${escapeHtml(String(s.rankScore))}/100</div></th>`)
    .join('');

  const bodyRows = (matrix.rows || [])
    .map((row) => {
      const bestSet = new Set(row.bestIndices || []);
      const worstSet = new Set(row.worstIndices || []);
      const cells = (row.values || [])
        .map((val, idx) => {
          const isBest = bestSet.has(idx);
          const isWorst = worstSet.has(idx);
          const style = isBest
            ? 'background:rgba(21,128,61,0.1);color:#15803d;font-weight:700;'
            : isWorst
              ? 'background:rgba(220,38,38,0.08);color:#b91c1c;'
              : '';
          const suffix = row.unit && typeof val === 'number' ? row.unit : '';
          return `<td class="num tabular" style="${style}">${escapeHtml(String(val))}${escapeHtml(suffix)}</td>`;
        })
        .join('');
      return `<tr><td><strong>${escapeHtml(row.label)}</strong></td>${cells}</tr>`;
    })
    .join('');

  return `
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th style="min-width:180px;">Metric</th>${headCols}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
    ${matrix.rankingFormula ? `<p class="xs muted mt-2"><strong>Ranking formula:</strong> ${escapeHtml(matrix.rankingFormula)}</p>` : ''}
  `;
}

