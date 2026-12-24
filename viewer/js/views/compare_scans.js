// Compare any two scans to track grade deltas, added/removed files, and new vs fixed findings.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';

export async function mount(container) {
  const list = await api.get('/api/intake/scans?limit=50');
  const scans = list.items || [];

  if (scans.length < 2) {
    container.innerHTML = renderEmptyState({ illustration: 'clock', title: 'Need at least 2 scans to compare', message: 'Run a second scan to track improvements and regressions side by side.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let baseId = scans[1].id;
  let headId = scans[0].id;
  let result = null;

  const render = () => {
    const opts = (sel) => scans.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === sel ? 'selected' : ''}>${escapeHtml(s.title)} (${escapeHtml(s.id.slice(-6))})</option>`).join('');
    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <div class="card-header">
            <div><h2 class="card-title">Compare Scans</h2><p class="card-subtitle">Track grade, secrets, risks, and cycle drift between two snapshots.</p></div>
            <div class="flex gap-2" style="flex-wrap:wrap;">
              <select class="select" id="cmp-base" style="width:210px;">${opts(baseId)}</select>
              <span class="muted">&rarr;</span>
              <select class="select" id="cmp-head" style="width:210px;">${opts(headId)}</select>
              <button type="button" class="btn btn-primary btn-sm" id="cmp-run">Compare</button>
            </div>
          </div>
          ${result ? `
            <div class="alert alert-info mb-4"><strong>${escapeHtml(result.trendSentence)}</strong></div>
            <div class="grid-stats">
              <div class="stat-card"><div class="stat-label">Grade</div><div class="stat-value">${escapeHtml(result.gradeBefore)} &rarr; ${escapeHtml(result.gradeAfter)}</div><div class="stat-meta">Delta: ${result.scoreDelta >= 0 ? '+' : ''}${result.scoreDelta}</div></div>
              <div class="stat-card"><div class="stat-label">Secrets</div><div class="stat-value">+${result.newSecrets} / -${result.fixedSecrets}</div><div class="stat-meta">New vs Fixed</div></div>
              <div class="stat-card"><div class="stat-label">Risks</div><div class="stat-value">+${result.newRisks} / -${result.fixedRisks}</div><div class="stat-meta">New vs Fixed</div></div>
              <div class="stat-card"><div class="stat-label">Cycles Delta</div><div class="stat-value">${result.cycleDelta >= 0 ? '+' : ''}${result.cycleDelta}</div><div class="stat-meta">Files +${result.filesAdded.length} / -${result.filesRemoved.length}</div></div>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    container.querySelector('#cmp-run')?.addEventListener('click', async () => {
      baseId = container.querySelector('#cmp-base')?.value || baseId;
      headId = container.querySelector('#cmp-head')?.value || headId;
      result = await api.get(`/api/analysis/compare?base=${encodeURIComponent(baseId)}&head=${encodeURIComponent(headId)}`);
      render();
    });
  };

  result = await api.get(`/api/analysis/compare?base=${encodeURIComponent(baseId)}&head=${encodeURIComponent(headId)}`);
  render();
}

