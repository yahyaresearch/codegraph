// Conservative dead-code view with kind tabs and confidence filter.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { mountDataTable } from '../ui/data_table.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { bindTabs, renderTabs } from '../ui/tabs.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'search', title: 'No scan selected', message: 'Run a scan to inspect potentially unused code.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let kind = 'file';
  let confidence = '';

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div><h2 class="card-title">Dead Code Candidates</h2><p class="card-subtitle">Best-effort static analysis. Always verify dynamic imports before deleting.</p></div>
        <select class="select" id="dc-conf" style="width:160px;"><option value="">All confidence</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
      </div>
      <div id="dc-tabs"></div>
      <div id="dc-table"></div>
    </div>
  `;

  const loadAndRender = async () => {
    container.querySelector('#dc-tabs').innerHTML = renderTabs(
      [
        { id: 'file', label: 'Unused Files', icon: 'file' },
        { id: 'export', label: 'Unused Exports', icon: 'code' },
        { id: 'function', label: 'Functions', icon: 'zap' },
        { id: 'unreachable', label: 'Unreachable', icon: 'alert' },
      ],
      kind,
    );
    const qs = new URLSearchParams({ kind, limit: '200' });
    if (confidence) qs.set('confidence', confidence);
    const data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/dead-code?${qs.toString()}`);

    mountDataTable(container.querySelector('#dc-table'), {
      rows: data.items || [],
      total: data.total || 0,
      exportFilename: `dead-code-${kind}-${scanId}.csv`,
      emptyTitle: 'No candidates found',
      columns: [
        { key: 'path', label: 'Location', render: (r) => `<code class="xs">${escapeHtml(r.path)}:${escapeHtml(String(r.line))}</code>` },
        { key: 'symbol', label: 'Symbol', render: (r) => r.symbol ? `<code>${escapeHtml(r.symbol)}</code>` : '<span class="muted">-</span>' },
        { key: 'confidence', label: 'Confidence', render: (r) => `<span class="pill pill-${r.confidence === 'high' ? 'danger' : r.confidence === 'medium' ? 'warning' : 'info'}">${escapeHtml(r.confidence)}</span>` },
        { key: 'reason', label: 'Reason' },
      ],
    });
  };

  container.querySelector('#dc-conf')?.addEventListener('change', (ev) => { confidence = ev.target.value; void loadAndRender(); });
  const unbindTabs = bindTabs(container.querySelector('#dc-tabs'), (next) => { kind = next; void loadAndRender(); });
  await loadAndRender();
  return () => unbindTabs();
}

