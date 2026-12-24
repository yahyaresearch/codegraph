// Directory of all code scans with source icon, status pill, stats, open, and delete actions.
import { api } from '../core/api.js';
import { hasPermission } from '../core/store.js';
import { escapeHtml, formatBytes, formatNumber, iconSvg, relativeTime } from '../core/utils.js';
import { confirmDialog } from '../ui/confirm.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { toast } from '../ui/toast.js';

const KIND_ICON = { git: 'git-branch', zip: 'archive', folder: 'folder', paste: 'code' };

export async function mount(container, { navigate }) {
  let scans = [];
  const canScan = hasPermission('scans');

  const load = async () => {
    try {
      const data = await api.get('/api/intake/scans?limit=100');
      scans = data.items || [];
    } catch (err) {
      toast({ type: 'danger', message: err.message });
    }
  };

  const render = () => {
    const bodyHtml =
      scans.length === 0
        ? renderEmptyState({
            illustration: 'graph',
            title: 'No code scans yet',
            message: 'Start a scan from a public Git link, ZIP upload, local folder, or pasted code.',
            actionLabel: canScan ? 'New Scan' : '',
            actionHref: canScan ? '#/scan/new' : '',
          })
        : `
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Scan</th><th>Source</th><th>Status</th><th class="num">Files</th><th class="num">Lines</th><th class="num">Size</th><th>When</th><th class="num">Actions</th></tr></thead>
              <tbody>
                ${scans
                  .map(
                    (s) => `
                    <tr>
                      <td>
                        <strong class="flex items-center gap-2">${iconSvg(KIND_ICON[s.sourceKind] || 'folder', 'icon icon-sm')}<span>${escapeHtml(s.title)}</span></strong>
                        <div class="xs muted truncate" style="max-width:260px;">${escapeHtml(s.sourceOrigin)}</div>
                      </td>
                      <td><span class="badge">${escapeHtml(s.sourceKind)}</span></td>
                      <td><span class="pill pill-${s.status === 'completed' ? 'success' : s.status === 'failed' ? 'danger' : 'info'}">${escapeHtml(s.status)}</span></td>
                      <td class="num">${escapeHtml(formatNumber(s.filesScanned))}</td>
                      <td class="num">${escapeHtml(formatNumber(s.totalLines))}</td>
                      <td class="num">${escapeHtml(formatBytes(s.bytesTotal))}</td>
                      <td class="xs muted">${escapeHtml(relativeTime(s.createdAt))}</td>
                      <td class="num">
                        <div class="flex gap-2" style="justify-content:flex-end;">
                          <a href="#/scans/${encodeURIComponent(s.id)}" class="btn btn-sm btn-primary">Open</a>
                          ${canScan ? `<button type="button" class="btn btn-danger btn-sm" data-del-scan="${escapeHtml(s.id)}" aria-label="Delete scan">${iconSvg('trash', 'icon icon-sm')}</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div><h2 class="card-title">Scans</h2><p class="card-subtitle">All intake scans stored in your local workspace.</p></div>
          <div class="flex gap-2">
            <a href="#/compare" class="btn btn-sm">${iconSvg('sliders', 'icon icon-sm')}<span>Compare</span></a>
            ${canScan ? `<a href="#/scan/new" class="btn btn-primary btn-sm">${iconSvg('plus', 'icon icon-sm')}<span>New Scan</span></a>` : ''}
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;
  };

  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-del-scan]');
    if (!btn) return;
    const id = btn.getAttribute('data-del-scan');
    const ok = await confirmDialog({ title: 'Delete scan?', message: 'Deletes this scan report and its temporary workspace folder.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      await api.del(`/api/intake/scans/${encodeURIComponent(id)}`);
      toast({ type: 'success', message: 'Scan deleted.' });
      await load();
      render();
    } catch (err) {
      toast({ type: 'danger', message: err.message });
    }
  };

  await load();
  render();
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

