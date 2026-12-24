// Ranked contributors list with initials avatar, share bar, bot/90d filters, search, CSV export, and author detail drawer.
import { api } from '../core/api.js';
import { escapeHtml, formatDate, formatNumber, iconSvg } from '../core/utils.js';
import { renderAvatar } from '../ui/avatar.js';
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
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Scan a Git repository first to inspect contributors.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let hideBots = true;
  let activeOnly = false;
  let search = '';
  let authors = [];
  let selectedDetail = null;

  const load = async () => {
    const qs = new URLSearchParams();
    if (hideBots) qs.set('hideBots', '1');
    if (activeOnly) qs.set('activeOnly', '1');
    if (search.trim()) qs.set('q', search.trim());
    const data = await api.get(`/api/git/${encodeURIComponent(scanId)}/authors?${qs.toString()}`);
    authors = data.items || [];
  };

  const render = () => {
    const maxCommits = Math.max(1, ...authors.map((a) => Number(a.commits || 0)));
    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Contributors</h2>
              <p class="card-subtitle">Merged local Git identities (.mailmap, noreply handles, and bot detection).</p>
            </div>
            <div class="flex gap-2" style="flex-wrap:wrap;">
              <input type="search" class="input" data-field="search" value="${escapeHtml(search)}" placeholder="Search name or email..." style="width:200px;">
              <label class="flex items-center gap-1 small"><input type="checkbox" data-field="hideBots" ${hideBots ? 'checked' : ''}><span>Hide bots</span></label>
              <label class="flex items-center gap-1 small"><input type="checkbox" data-field="activeOnly" ${activeOnly ? 'checked' : ''}><span>Active 90d</span></label>
              <button type="button" class="btn btn-sm" data-action="export-csv">${iconSvg('download', 'icon icon-sm')}<span>Export CSV</span></button>
            </div>
          </div>

          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>#</th><th>Contributor</th><th>Commits</th><th class="num">Added / Removed</th><th class="num">Active Days</th><th>Last Seen</th><th class="num">Details</th></tr></thead>
              <tbody>
                ${authors.map((a) => `
                  <tr>
                    <td class="tabular">${escapeHtml(String(a.rank || '-'))}</td>
                    <td>
                      <div class="flex items-center gap-2">
                        ${renderAvatar(a.name, { size: 30 })}
                        <div>
                          <strong>${escapeHtml(a.name)}</strong> ${a.isBot ? '<span class="badge">BOT</span>' : ''}
                          <div class="xs muted">${escapeHtml((a.emails || [])[0] || '')}</div>
                        </div>
                      </div>
                    </td>
                    <td style="min-width:160px;">
                      <div class="flex items-center gap-2">
                        <strong class="tabular">${escapeHtml(formatNumber(a.commits))}</strong>
                        <span class="xs muted">(${escapeHtml(String(a.sharePct))}%)</span>
                      </div>
                      <div style="height:6px;background:var(--lavender-100);border-radius:4px;overflow:hidden;margin-top:4px;">
                        <div style="width:${Math.max(2, (Number(a.commits) / maxCommits) * 100).toFixed(1)}%;height:100%;background:var(--purple-600);"></div>
                      </div>
                    </td>
                    <td class="num tabular xs"><span style="color:#15803d;">+${escapeHtml(formatNumber(a.additions))}</span> / <span style="color:#b91c1c;">-${escapeHtml(formatNumber(a.deletions))}</span></td>
                    <td class="num tabular">${escapeHtml(String(a.activeDays || 0))}</td>
                    <td class="xs muted">${a.lastCommitAt ? escapeHtml(formatDate(a.lastCommitAt)) : '-'}</td>
                    <td class="num"><button type="button" class="btn btn-sm" data-author="${escapeHtml(a.authorKey)}">Inspect</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="7" class="muted">No matching contributors found.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        ${selectedDetail ? `
          <div class="card">
            <div class="card-header">
              <div class="flex items-center gap-2">
                ${renderAvatar(selectedDetail.author.name, { size: 36 })}
                <div>
                  <h3 class="card-title">${escapeHtml(selectedDetail.author.name)}</h3>
                  <p class="card-subtitle">${escapeHtml((selectedDetail.author.emails || []).join(', '))} &middot; Longest streak: ${escapeHtml(String(selectedDetail.author.streakDays || 0))} day(s)</p>
                </div>
              </div>
              <button type="button" class="btn btn-sm" data-action="close-detail">Close</button>
            </div>
            <div class="grid-2">
              <div>
                <h4 class="small muted mb-2">Top Files Touched</h4>
                ${(selectedDetail.author.topFiles || []).map((f) => `<div class="flex justify-between xs" style="padding:4px 0;border-bottom:1px solid var(--border);"><code>${escapeHtml(f.path)}</code><strong>${escapeHtml(String(f.commits))}</strong></div>`).join('') || '<p class="xs muted">No file records.</p>'}
              </div>
              <div>
                <h4 class="small muted mb-2">Recent Commits</h4>
                ${(selectedDetail.recentCommits || []).slice(0, 10).map((c) => `<div class="xs" style="padding:4px 0;border-bottom:1px solid var(--border);"><code>${escapeHtml((c.sha || '').slice(0, 7))}</code> ${escapeHtml(c.subject || '')}</div>`).join('') || '<p class="xs muted">No commits.</p>'}
              </div>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  };

  const onClick = async (ev) => {
    const authBtn = ev.target.closest('[data-author]');
    if (authBtn) {
      const key = authBtn.getAttribute('data-author');
      selectedDetail = await api.get(`/api/git/${encodeURIComponent(scanId)}/authors/${encodeURIComponent(key)}`);
      render();
      return;
    }
    const action = ev.target.closest('[data-action]')?.getAttribute('data-action');
    if (action === 'close-detail') {
      selectedDetail = null;
      render();
      return;
    }
    if (action === 'export-csv') {
      const header = ['Rank', 'Name', 'Email', 'Commits', 'SharePct', 'Additions', 'Deletions', 'ActiveDays', 'Bot'].join(',');
      const rows = authors.map((a) => [a.rank, JSON.stringify(a.name), JSON.stringify((a.emails || [])[0] || ''), a.commits, a.sharePct, a.additions, a.deletions, a.activeDays, a.isBot ? 'yes' : 'no'].join(','));
      const blob = new Blob([`\uFEFF${header}\n${rows.join('\n')}\n`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `contributors-${scanId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const onChange = async (ev) => {
    const field = ev.target.getAttribute('data-field');
    if (!field) return;
    if (field === 'hideBots') hideBots = ev.target.checked;
    if (field === 'activeOnly') activeOnly = ev.target.checked;
    if (field === 'search') search = ev.target.value;
    await load();
    render();
  };

  await load();
  render();
  container.addEventListener('click', onClick);
  container.addEventListener('change', onChange);
  return () => {
    container.removeEventListener('click', onClick);
    container.removeEventListener('change', onChange);
  };
}

