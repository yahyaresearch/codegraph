// Bus factor and code ownership risks joined with complexity and dependents.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { renderTreemap } from '../ui/treemap.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Select a scan with local Git history to evaluate bus factor.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const bf = await api.get(`/api/git/${encodeURIComponent(scanId)}/bus-factor`);
  const treemapItems = (bf.folders || []).map((f) => ({
    label: f.folder,
    value: Number(f.totalCommits || 1),
    grade: f.topOwnerSharePct >= 85 ? 'F' : f.topOwnerSharePct >= 70 ? 'C' : 'A',
    subtitle: `${f.topOwnerName} (${f.topOwnerSharePct}%)`,
  }));

  container.innerHTML = `
    <div class="flex-col gap-4">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Bus Factor &amp; Ownership</h2>
            <p class="card-subtitle">${escapeHtml(bf.summary || '')}</p>
          </div>
          <span class="pill ${bf.riskLevel === 'healthy' ? 'pill-success' : bf.riskLevel === 'moderate' ? 'pill-warning' : 'pill-danger'}">
            Bus Factor: ${escapeHtml(String(bf.projectBusFactor || 0))} (${escapeHtml(bf.riskLevel || '')})
          </span>
        </div>
        <div class="flex-col gap-2">
          ${(bf.recommendations || []).map((r) => `<div class="small" style="padding:6px 10px;background:var(--lavender-50);border-radius:8px;">${escapeHtml(r)}</div>`).join('') || '<p class="small muted">No concentration risks detected.</p>'}
        </div>
      </div>

      <div class="card">
        <h3 class="card-title mb-3">Folder Ownership Map</h3>
        ${renderTreemap(treemapItems, { emptyText: 'No folder ownership data yet.' })}
      </div>

      <div class="card">
        <h3 class="card-title mb-3">High-Concentration Files (${escapeHtml(String(bf.singleOwnerFileCount || 0))})</h3>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>File</th><th>Primary Owner</th><th class="num">Share</th><th class="num">Commits</th><th class="num">Complexity</th><th class="num">Dependents</th><th>Recommendation</th></tr></thead>
            <tbody>
              ${(bf.riskyFiles || []).map((f) => `
                <tr>
                  <td><code>${escapeHtml(f.path)}</code></td>
                  <td>${escapeHtml(f.ownerName)}</td>
                  <td class="num tabular">${escapeHtml(String(f.ownerSharePct))}%</td>
                  <td class="num tabular">${escapeHtml(String(f.commits))}</td>
                  <td class="num tabular">${escapeHtml(String(f.complexity))}</td>
                  <td class="num tabular">${escapeHtml(String(f.dependents))}</td>
                  <td class="xs muted">${escapeHtml(f.recommendation)}</td>
                </tr>
              `).join('') || '<tr><td colspan="7" class="muted">No single-owner risky files above threshold.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

