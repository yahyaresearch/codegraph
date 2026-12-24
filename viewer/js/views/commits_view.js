// Paginated commit browser with search, author filter, date range, and size badges.
import { api } from '../core/api.js';
import { escapeHtml, formatDate, formatNumber } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Select a scan with local Git history to browse commits.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let q = '';
  let offset = 0;
  const limit = 50;
  let data = { items: [], total: 0 };

  const load = async () => {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (q.trim()) qs.set('q', q.trim());
    data = await api.get(`/api/git/${encodeURIComponent(scanId)}/commits?${qs.toString()}`);
  };

  const render = () => {
    const total = Number(data.total || 0);
    const items = data.items || [];
    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Commits (${escapeHtml(formatNumber(total))})</h2>
            <p class="card-subtitle">Local history subjects only; diffs and file contents are never stored.</p>
          </div>
          <div class="flex gap-2">
            <input type="search" class="input" data-field="q" value="${escapeHtml(q)}" placeholder="Search subject or SHA..." style="width:220px;">
            <button type="button" class="btn btn-sm" data-action="search">Search</button>
          </div>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>SHA</th><th>Subject</th><th>Author</th><th class="num">+/-</th><th class="num">Files</th><th>Date</th></tr></thead>
            <tbody>
              ${items.map((c) => `
                <tr>
                  <td><code class="xs">${escapeHtml((c.sha || '').slice(0, 7))}</code></td>
                  <td>${escapeHtml(c.subject || '')} ${Number(c.is_merge) === 1 ? '<span class="badge">merge</span>' : ''}</td>
                  <td class="small">${escapeHtml(c.author_name || 'Unknown')}</td>
                  <td class="num xs tabular"><span style="color:#15803d;">+${escapeHtml(String(c.additions))}</span> / <span style="color:#b91c1c;">-${escapeHtml(String(c.deletions))}</span></td>
                  <td class="num tabular xs">${escapeHtml(String(c.files_changed))}</td>
                  <td class="xs muted">${escapeHtml(formatDate(c.committed_at))}</td>
                </tr>
              `).join('') || '<tr><td colspan="6" class="muted">No commits matched.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="flex justify-between items-center mt-3 small">
          <span class="muted">Showing ${items.length ? offset + 1 : 0}-${offset + items.length} of ${total}</span>
          <div class="flex gap-2">
            <button type="button" class="btn btn-sm" data-action="prev" ${offset === 0 ? 'disabled' : ''}>Previous</button>
            <button type="button" class="btn btn-sm" data-action="next" ${offset + limit >= total ? 'disabled' : ''}>Next</button>
          </div>
        </div>
      </div>
    `;
  };

  const onClick = async (ev) => {
    const action = ev.target.closest('[data-action]')?.getAttribute('data-action');
    if (!action) return;
    if (action === 'search') {
      q = container.querySelector('[data-field="q"]')?.value || '';
      offset = 0;
    } else if (action === 'prev' && offset >= limit) {
      offset -= limit;
    } else if (action === 'next') {
      offset += limit;
    }
    await load();
    render();
  };

  await load();
  render();
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

