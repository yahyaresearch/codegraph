// Masked secrets triage screen with rotation warning banner and status updates.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { mountDataTable } from '../ui/data_table.js';
import { openDrawer } from '../ui/drawer.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { mountFilterBar } from '../ui/filter_bar.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'shield', title: 'No scan selected', message: 'Run a scan to check for leaked keys, tokens, and credentials.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let filters = { severity: '', status: '' };
  let offset = 0;
  const limit = 50;

  container.innerHTML = `
    <div class="card">
      <div class="card-header"><div><h2 class="card-title">Secrets &amp; Credentials</h2><p class="card-subtitle">Only masked previews and SHA-256 fingerprints are stored—never plaintext secrets.</p></div></div>
      <div class="alert alert-warning mb-4">
        <div><strong>Rotate any real secret even after removing it from code.</strong> Once committed or shared, treat keys and passwords as compromised.</div>
      </div>
      <div id="sec-filters"></div>
      <div id="sec-table"></div>
    </div>
  `;

  const loadAndRender = async () => {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (filters.severity) qs.set('severity', filters.severity);
    if (filters.status) qs.set('status', filters.status);
    const data = await api.get(`/api/scans/${encodeURIComponent(scanId)}/secrets?${qs.toString()}`);

    mountDataTable(container.querySelector('#sec-table'), {
      rows: data.items || [],
      total: data.total || 0,
      limit,
      offset,
      exportFilename: `secrets-${scanId}.csv`,
      emptyTitle: 'No potential secrets detected',
      emptyMessage: 'Great news—no matching secret patterns were found for the active filter.',
      columns: [
        { key: 'severity', label: 'Severity', render: (r) => `<span class="pill pill-${r.severity === 'critical' || r.severity === 'high' ? 'danger' : r.severity === 'medium' ? 'warning' : 'info'}">${escapeHtml(r.severity)}</span>` },
        { key: 'rule_name', label: 'Rule', render: (r) => `<strong>${escapeHtml(r.rule_name)}</strong>` },
        { key: 'masked_value', label: 'Masked', render: (r) => `<code>${escapeHtml(r.masked_value)}</code>` },
        { key: 'file_path', label: 'Location', render: (r) => `<code class="xs">${escapeHtml(r.file_path)}:${escapeHtml(String(r.line))}</code>` },
        { key: 'status', label: 'Status', render: (r) => `<span class="badge">${escapeHtml(r.status)}</span>` },
      ],
      onPage: (next) => { offset = next; void loadAndRender(); },
      onRowClick: (row) => {
        const d = openDrawer({
          title: row.rule_name,
          contentHtml: `
            <div class="flex-col gap-3">
              <div><span class="xs muted">Location</span><div><code>${escapeHtml(row.file_path)}:${escapeHtml(String(row.line))}</code></div></div>
              <div><span class="xs muted">Masked Preview</span><div><code>${escapeHtml(row.masked_value)}</code> (entropy ${escapeHtml(String(row.entropy))})</div></div>
              <div class="alert alert-info"><div><strong>How to fix:</strong> ${escapeHtml(row.remediation)}</div></div>
              <div class="field"><label class="field-label">Status</label><select class="select" id="sec-st"><option value="open" ${row.status === 'open' ? 'selected' : ''}>Open</option><option value="ignored" ${row.status === 'ignored' ? 'selected' : ''}>Ignored</option><option value="resolved" ${row.status === 'resolved' ? 'selected' : ''}>Resolved</option></select></div>
              <div class="field"><label class="field-label">Note</label><textarea class="textarea" id="sec-note" rows="3">${escapeHtml(row.note || '')}</textarea></div>
              <button type="button" class="btn btn-primary" id="sec-save">Save Status</button>
            </div>
          `,
        });
        d.el.querySelector('#sec-save')?.addEventListener('click', async () => {
          try {
            await api.patch(`/api/scans/${encodeURIComponent(scanId)}/secrets/${row.id}`, {
              status: d.el.querySelector('#sec-st')?.value,
              note: d.el.querySelector('#sec-note')?.value.trim() || '',
            });
            d.close();
            toast({ type: 'success', message: 'Secret status updated.' });
            void loadAndRender();
          } catch (err) {
            toast({ type: 'danger', message: err.message });
          }
        });
      },
    });
  };

  mountFilterBar(container.querySelector('#sec-filters'), {
    values: filters,
    fields: [
      { key: 'severity', label: 'Severity', type: 'select', options: ['critical', 'high', 'medium', 'low'] },
      { key: 'status', label: 'Status', type: 'select', options: ['open', 'ignored', 'resolved'] },
    ],
    onChange: (next) => { filters = next; offset = 0; void loadAndRender(); },
  });

  await loadAndRender();
}

