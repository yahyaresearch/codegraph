// Health Grade dashboard with A-F ring gauge, factor breakdown bars, treemap, and worst 20 files table.
import { api } from '../core/api.js';
import { escapeHtml, formatNumber } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { renderGradeGauge } from '../ui/gauge.js';
import { renderTreemap } from '../ui/treemap.js';

export async function mount(container, { params, navigate }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'shield', title: 'No health report yet', message: 'Run a scan to compute A-F project and file grades.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/health`);
  const project = data.project || { score: 0, grade: '-', factors: [] };
  const files = data.files || [];

  const factorsHtml = (project.factors || [])
    .map(
      (f) => `
      <div style="padding:10px 0;border-bottom:1px solid var(--border);">
        <div class="flex justify-between items-center mb-1">
          <strong class="small">${escapeHtml(f.label)}</strong>
          <span class="badge tabular">${escapeHtml(String(f.score))}/100</span>
        </div>
        <div style="height:7px;background:var(--lavender-100);border-radius:99px;overflow:hidden;margin:6px 0;">
          <div style="height:100%;width:${Math.max(2, Math.min(100, Number(f.score)))}%;background:${f.score >= 80 ? '#15803d' : f.score >= 60 ? '#7c3aed' : '#b91c1c'};"></div>
        </div>
        <div class="xs muted">${escapeHtml(f.sentence)}</div>
      </div>
    `,
    )
    .join('');

  container.innerHTML = `
    <div class="flex-col gap-4">
      <div class="card">
        <div class="grid-2" style="align-items:center;">
          <div style="display:flex;justify-content:center;">${renderGradeGauge({ score: project.score, grade: project.grade, label: 'Project Health Grade', size: 170 })}</div>
          <div>${factorsHtml || '<div class="muted small">No health factors calculated.</div>'}</div>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title mb-3">Module Health Treemap</h3>
        ${renderTreemap(files)}
      </div>

      <div class="card">
        <h3 class="card-title mb-3">Lowest-Scoring Files</h3>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>File</th><th>Grade</th><th class="num">Score</th><th class="num">Lines</th><th class="num">Complexity</th></tr></thead>
            <tbody>
              ${files.slice(0, 20).map((f) => `<tr data-hf-path="${escapeHtml(f.path)}" style="cursor:pointer;"><td><code class="xs">${escapeHtml(f.path)}</code></td><td><span class="grade-badge grade-${escapeHtml(f.grade)}">${escapeHtml(f.grade)}</span></td><td class="num">${escapeHtml(String(f.score))}</td><td class="num">${escapeHtml(formatNumber(f.loc || 0))}</td><td class="num">${escapeHtml(String(f.complexity || 1))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No files scored.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-tm-path], [data-hf-path]').forEach((el) => {
    el.addEventListener('click', () => {
      const p = el.getAttribute('data-tm-path') || el.getAttribute('data-hf-path');
      if (p) navigate(`/code/${encodeURIComponent(scanId)}?path=${encodeURIComponent(p)}`);
    });
  });
}

