// Circular dependency cycles view with suggested break points.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Run a scan to inspect import cycles.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/cycles`);
  const items = data.items || [];

  container.innerHTML = `
    <div class="card">
      <div class="card-header"><div><h2 class="card-title">Dependency Cycles</h2><p class="card-subtitle">Strongly connected components detected by Tarjan's algorithm.</p></div></div>
      ${items.length === 0 ? renderEmptyState({ illustration: 'check', title: 'No circular imports!', message: 'Your dependency graph is completely acyclic.' }) : `
        <div class="flex-col gap-3">
          ${items.map((c) => `
            <div class="card" style="box-shadow:none;background:var(--surface-alt);">
              <div class="flex justify-between items-center mb-2">
                <strong>${escapeHtml(c.cycleId)} (${c.size} modules)</strong>
                <span class="pill pill-${c.severity === 'critical' || c.severity === 'high' ? 'danger' : 'warning'}">${escapeHtml(c.severity)}</span>
              </div>
              <div class="xs mb-2">${c.paths.map((p) => `<span class="badge" style="margin:2px;"><code>${escapeHtml(p)}</code></span>`).join(' &rarr; ')}</div>
              <div class="alert alert-info small"><div><strong>Suggested break:</strong> ${escapeHtml(c.suggestedBreak?.reason || '')}</div></div>
            </div>
          `).join('')}
        </div>
      `}
    </div>
  `;
}

