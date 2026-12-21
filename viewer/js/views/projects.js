// Saved projects directory with search, sort, grade badge, scan trigger, and confirmed delete.
import { api } from '../core/api.js';
import { hasPermission } from '../core/store.js';
import { escapeHtml, iconSvg, relativeTime } from '../core/utils.js';
import { confirmDialog } from '../ui/confirm.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { query, navigate }) {
  let repos = [];
  let search = query?.get('q') || '';
  let sortBy = 'recent';
  const canScan = hasPermission('scans');

  const load = async () => {
    try {
      const data = await api.get('/api/easy/repos');
      repos = data.repos || [];
    } catch (err) {
      toast({ type: 'danger', title: 'Could not load projects', message: err.message });
    }
  };

  const render = () => {
    const q = search.trim().toLowerCase();
    let list = repos.filter((r) => {
      if (!q) return true;
      return String(r.name || '').toLowerCase().includes(q) || String(r.localPath || r.sourceUrl || '').toLowerCase().includes(q);
    });

    list = [...list].sort((a, b) => {
      if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      if (sortBy === 'grade') return Number(b.lastScore ?? -1) - Number(a.lastScore ?? -1);
      return String(b.lastScannedAt || b.createdAt || '').localeCompare(String(a.lastScannedAt || a.createdAt || ''));
    });

    const bodyHtml =
      list.length === 0
        ? renderEmptyState({
            illustration: 'folder',
            title: repos.length === 0 ? 'No projects yet' : 'No matching projects',
            message: repos.length === 0 ? 'Scan a local folder from Home to register your first project.' : 'Try clearing your search filter.',
            actionLabel: repos.length === 0 ? 'Go to Home' : '',
            actionHref: repos.length === 0 ? '#/home' : '',
          })
        : `
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr><th>Project</th><th>Source</th><th>Grade</th><th>Status</th><th>Last Scan</th><th class="num">Actions</th></tr>
              </thead>
              <tbody>
                ${list
                  .map((r) => {
                    const grade = r.lastGrade || '-';
                    const badgeCls = ['A', 'B', 'C', 'D', 'F'].includes(grade) ? `grade-${grade}` : '';
                    return `
                    <tr>
                      <td>
                        <strong>${escapeHtml(r.name)}</strong>
                        <div class="xs muted truncate" style="max-width:300px;">${escapeHtml(r.localPath || r.sourceUrl || '')}</div>
                      </td>
                      <td><span class="badge">${escapeHtml(r.sourceType || 'local')}</span></td>
                      <td>${badgeCls ? `<span class="grade-badge ${badgeCls}">${escapeHtml(grade)}</span>` : '<span class="muted">-</span>'}</td>
                      <td><span class="pill pill-${r.status === 'error' ? 'danger' : r.status === 'scanning' ? 'info' : 'success'}">${escapeHtml(r.status || 'ready')}</span></td>
                      <td class="muted xs">${escapeHtml(relativeTime(r.lastScannedAt || r.createdAt))}</td>
                      <td class="num">
                        <div class="flex gap-2" style="justify-content:flex-end;">
                          ${canScan && r.localPath ? `<button type="button" class="btn btn-sm" data-action="rescan" data-id="${escapeHtml(r.id)}">${iconSvg('refresh', 'icon icon-sm')}<span>Rescan</span></button>` : ''}
                          ${canScan ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHtml(r.id)}" aria-label="Delete">${iconSvg('trash', 'icon icon-sm')}</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Projects</h2>
            <p class="card-subtitle">All local repositories tracked in this workspace.</p>
          </div>
          <div class="flex gap-2" style="flex-wrap:wrap;">
            <input class="input" id="cg-proj-search" type="search" placeholder="Search projects..." value="${escapeHtml(search)}" style="width:220px;" />
            <select class="select" id="cg-proj-sort" style="width:160px;">
              <option value="recent" ${sortBy === 'recent' ? 'selected' : ''}>Sort: Recent</option>
              <option value="name" ${sortBy === 'name' ? 'selected' : ''}>Sort: Name</option>
              <option value="grade" ${sortBy === 'grade' ? 'selected' : ''}>Sort: Score</option>
            </select>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;

    container.querySelector('#cg-proj-search')?.addEventListener('input', (ev) => {
      search = ev.target.value;
      render();
    });
    container.querySelector('#cg-proj-sort')?.addEventListener('change', (ev) => {
      sortBy = ev.target.value;
      render();
    });
  };

  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const id = btn.getAttribute('data-id');
    const repo = repos.find((r) => r.id === id);
    if (!repo) return;

    if (action === 'rescan' && repo.localPath) {
      btn.disabled = true;
      try {
        const res = await api.post('/api/easy/scan-local-job', { path: repo.localPath, name: repo.name });
        navigate(`/jobs/${encodeURIComponent(res.job.id)}`);
      } catch (err) {
        toast({ type: 'danger', message: err.message });
        btn.disabled = false;
      }
    } else if (action === 'delete') {
      const ok = await confirmDialog({
        title: `Delete "${repo.name}"?`,
        message: 'This removes the project record from CodeGraph. Your files on disk are never touched.',
        confirmLabel: 'Delete project',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/easy/repos/${encodeURIComponent(repo.id)}`);
        toast({ type: 'success', message: `Removed "${repo.name}".` });
        await load();
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    }
  };

  await load();
  render();
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

