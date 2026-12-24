// Manifest dependencies view with offline notice, pin status badges, and ecosystem chart.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderBarChart } from '../ui/bar_chart.js';
import { mountDataTable } from '../ui/data_table.js';
import { renderEmptyState } from '../ui/empty_state.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'database', title: 'No scan selected', message: 'Run a scan to inspect manifest dependencies.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/dependencies`);
  const items = data.items || [];
  const ecoCounts = {};
  for (const d of items) ecoCounts[d.ecosystem] = (ecoCounts[d.ecosystem] || 0) + 1;

  container.innerHTML = `
    <div class="flex-col gap-4">
      <div class="card">
        <div class="card-header"><div><h2 class="card-title">Dependencies</h2><p class="card-subtitle">Parsed from package.json, requirements.txt, go.mod, Cargo.toml, and composer.json.</p></div></div>
        <div class="alert alert-info mb-4"><div><strong>Offline mode:</strong> No external vulnerability database lookup is performed. Version pinning and source hygiene flags are computed locally.</div></div>
        ${renderBarChart(Object.entries(ecoCounts).map(([label, value]) => ({ label, value })), { emptyText: 'No manifest files found.' })}
      </div>
      <div class="card"><div id="dep-table"></div></div>
    </div>
  `;

  mountDataTable(container.querySelector('#dep-table'), {
    rows: items,
    total: items.length,
    exportFilename: `dependencies-${scanId}.csv`,
    emptyTitle: 'No dependencies found',
    columns: [
      { key: 'ecosystem', label: 'Ecosystem', render: (r) => `<span class="badge">${escapeHtml(r.ecosystem)}</span>` },
      { key: 'name', label: 'Package', render: (r) => `<strong>${escapeHtml(r.name)}</strong>` },
      { key: 'version_spec', label: 'Version', render: (r) => `<code>${escapeHtml(r.version_spec)}</code>` },
      { key: 'pin_kind', label: 'Pinning', render: (r) => `<span class="pill pill-${r.pin_kind === 'pinned' ? 'success' : r.pin_kind === 'wildcard' || r.pin_kind === 'git' ? 'danger' : 'info'}">${escapeHtml(r.pin_kind)}</span>` },
      { key: 'manifest', label: 'Manifest', render: (r) => `<code class="xs muted">${escapeHtml(r.manifest)}</code>` },
    ],
  });
}

