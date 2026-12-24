// Comments & TODO/FIXME/HACK explorer with commented-out code filter and context drawer.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { bindSnippetCopy, renderCodeSnippet } from '../ui/code_snippet.js';
import { mountDataTable } from '../ui/data_table.js';
import { openDrawer } from '../ui/drawer.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { mountFilterBar } from '../ui/filter_bar.js';
import { bindTabs, renderTabs } from '../ui/tabs.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'search', title: 'No scan selected', message: 'Run a scan to search comments, TODOs, and commented-out code.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let tab = 'all';
  let filters = { tag: '', kind: '', language: '', q: '' };
  let offset = 0;
  const limit = 50;
  let rows = [];
  let total = 0;
  let tagCounts = {};

  container.innerHTML = `
    <div class="card">
      <div class="card-header"><div><h2 class="card-title">Comments &amp; TODO Explorer</h2><p class="card-subtitle">Search extracted comments with exact file and line numbers.</p></div></div>
      <div id="ce-tabs"></div>
      <div id="ce-chips" class="flex gap-2 mb-3" style="flex-wrap:wrap;"></div>
      <div id="ce-filters"></div>
      <div id="ce-table"></div>
    </div>
  `;

  const loadAndRender = async () => {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (filters.tag) qs.set('tag', filters.tag);
    if (tab === 'commented_code') qs.set('kind', 'commented_code');
    else if (filters.kind) qs.set('kind', filters.kind);
    if (filters.language) qs.set('language', filters.language);
    if (filters.q) qs.set('q', filters.q);

    const data = await api.get(`/api/scans/${encodeURIComponent(scanId)}/comments?${qs.toString()}`);
    rows = data.items || [];
    total = data.total || 0;
    tagCounts = data.tagCounts || {};

    container.querySelector('#ce-tabs').innerHTML = renderTabs(
      [
        { id: 'all', label: 'All Comments', icon: 'file-code' },
        { id: 'commented_code', label: 'Commented-Out Code', icon: 'code' },
      ],
      tab,
    );

    container.querySelector('#ce-chips').innerHTML = Object.entries(tagCounts)
      .map(([tag, c]) => `<button type="button" class="badge" style="cursor:pointer;" data-chip-tag="${escapeHtml(tag)}">${escapeHtml(tag)}: ${escapeHtml(String(c))}</button>`)
      .join('');

    mountDataTable(container.querySelector('#ce-table'), {
      rows,
      total,
      limit,
      offset,
      exportFilename: `comments-${scanId}.csv`,
      emptyTitle: 'No matching comments',
      columns: [
        { key: 'file_path', label: 'File', render: (r) => `<code class="xs">${escapeHtml(r.file_path)}:${escapeHtml(String(r.line_start))}</code>` },
        { key: 'tag', label: 'Tag', render: (r) => (r.tag !== 'none' ? `<span class="pill pill-${r.tag === 'BUG' ? 'danger' : r.tag === 'FIXME' || r.tag === 'HACK' ? 'warning' : 'info'}">${escapeHtml(r.tag)}</span>` : '<span class="muted xs">-</span>') },
        { key: 'kind', label: 'Kind', render: (r) => `<span class="badge">${escapeHtml(r.kind)}</span>` },
        { key: 'text', label: 'Comment', render: (r) => `<div class="small truncate" style="max-width:440px;">${escapeHtml(r.text)}</div>` },
      ],
      onPage: (nextOffset) => { offset = nextOffset; void loadAndRender(); },
      onRowClick: (row) => {
        const html = renderCodeSnippet({ code: row.text, startLine: Number(row.line_start || 1), highlightLine: Number(row.line_start || 1), filePath: row.file_path });
        const d = openDrawer({ title: `${row.tag !== 'none' ? row.tag : row.kind} comment`, contentHtml: `<div class="mb-3 small muted">Priority: <strong>${escapeHtml(row.priority)}</strong>${row.author_hint ? ` &middot; Owner: <strong>${escapeHtml(row.author_hint)}</strong>` : ''}</div>${html}` });
        bindSnippetCopy(d.el, row.text);
      },
    });
  };

  mountFilterBar(container.querySelector('#ce-filters'), {
    values: filters,
    fields: [
      { key: 'q', label: 'Search text', placeholder: 'Search comment text...' },
      { key: 'tag', label: 'Tag', type: 'select', options: ['TODO', 'FIXME', 'HACK', 'XXX', 'BUG', 'NOTE', 'OPTIMIZE', 'DEPRECATED'] },
      { key: 'kind', label: 'Kind', type: 'select', options: ['line', 'block', 'doc', 'license', 'commented_code'] },
    ],
    onChange: (next) => { filters = next; offset = 0; void loadAndRender(); },
  });

  const unbindTabs = bindTabs(container.querySelector('#ce-tabs'), (next) => {
    tab = next;
    offset = 0;
    void loadAndRender();
  });

  const onChip = (ev) => {
    const chip = ev.target.closest('[data-chip-tag]');
    if (!chip) return;
    filters.tag = filters.tag === chip.getAttribute('data-chip-tag') ? '' : chip.getAttribute('data-chip-tag');
    offset = 0;
    void loadAndRender();
  };
  container.addEventListener('click', onChip);

  await loadAndRender();
  return () => { unbindTabs(); container.removeEventListener('click', onChip); };
}

