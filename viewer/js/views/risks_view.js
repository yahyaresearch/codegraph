// Static risk findings screen grouped by category with snippet context drawer.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { bindSnippetCopy, renderCodeSnippet } from '../ui/code_snippet.js';
import { mountDataTable } from '../ui/data_table.js';
import { openDrawer } from '../ui/drawer.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { mountFilterBar } from '../ui/filter_bar.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'shield', title: 'No scan selected', message: 'Run a scan to inspect security and reliability risks.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let filters = { severity: '', category: '' };
  let offset = 0;
  const limit = 50;

  container.innerHTML = `
    <div class="card">
      <div class="card-header"><div><h2 class="card-title">Static Code Risks</h2><p class="card-subtitle">Injection, XSS, weak crypto, unsafe calls, and configuration issues.</p></div></div>
      <div id="rk-chips" class="flex gap-2 mb-3" style="flex-wrap:wrap;"></div>
      <div id="rk-filters"></div>
      <div id="rk-table"></div>
    </div>
  `;

  const loadAndRender = async () => {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (filters.severity) qs.set('severity', filters.severity);
    if (filters.category) qs.set('category', filters.category);
    const data = await api.get(`/api/scans/${encodeURIComponent(scanId)}/risks?${qs.toString()}`);

    container.querySelector('#rk-chips').innerHTML = Object.entries(data.byCategory || {})
      .map(([cat, c]) => `<button type="button" class="badge" style="cursor:pointer;" data-rk-cat="${escapeHtml(cat)}">${escapeHtml(cat)}: ${escapeHtml(String(c))}</button>`)
      .join('');

    mountDataTable(container.querySelector('#rk-table'), {
      rows: data.items || [],
      total: data.total || 0,
      limit,
      offset,
      exportFilename: `risks-${scanId}.csv`,
      emptyTitle: 'No risk findings',
      columns: [
        { key: 'severity', label: 'Severity', render: (r) => `<span class="pill pill-${r.severity === 'critical' || r.severity === 'high' ? 'danger' : r.severity === 'medium' ? 'warning' : 'info'}">${escapeHtml(r.severity)}</span>` },
        { key: 'category', label: 'Category', render: (r) => `<span class="badge">${escapeHtml(r.category)}</span>` },
        { key: 'file_path', label: 'Location', render: (r) => `<code class="xs">${escapeHtml(r.file_path)}:${escapeHtml(String(r.line))}</code>` },
        { key: 'message', label: 'Finding', render: (r) => `<span class="small">${escapeHtml(r.message)}</span>` },
      ],
      onPage: (next) => { offset = next; void loadAndRender(); },
      onRowClick: (row) => {
        const snippetHtml = renderCodeSnippet({ code: row.snippet || '', startLine: Math.max(1, Number(row.line || 1) - 1), highlightLine: Number(row.line || 1), filePath: row.file_path });
        const d = openDrawer({
          title: row.rule_id,
          contentHtml: `<div class="mb-3"><span class="pill pill-warning">${escapeHtml(row.severity)}</span> <span class="badge">${escapeHtml(row.category)}</span></div><p class="small mb-3">${escapeHtml(row.message)}</p><div class="alert alert-info mb-3"><div><strong>Fix hint:</strong> ${escapeHtml(row.fix_hint)}</div></div>${snippetHtml}`,
        });
        bindSnippetCopy(d.el, row.snippet || '');
      },
    });
  };

  mountFilterBar(container.querySelector('#rk-filters'), {
    values: filters,
    fields: [
      { key: 'severity', label: 'Severity', type: 'select', options: ['critical', 'high', 'medium', 'low'] },
      { key: 'category', label: 'Category', type: 'select', options: ['injection', 'xss', 'crypto', 'auth', 'network', 'reliability', 'unsafe', 'config'] },
    ],
    onChange: (next) => { filters = next; offset = 0; void loadAndRender(); },
  });

  const onChip = (ev) => {
    const chip = ev.target.closest('[data-rk-cat]');
    if (!chip) return;
    filters.category = filters.category === chip.getAttribute('data-rk-cat') ? '' : chip.getAttribute('data-rk-cat');
    offset = 0;
    void loadAndRender();
  };
  container.addEventListener('click', onChip);

  await loadAndRender();
  return () => container.removeEventListener('click', onChip);
}

