// Batch scan 2 to 10 repository URLs, watch live progress, retry failed, and inspect the comparison matrix.
import { api } from '../core/api.js';
import { hasPermission } from '../core/store.js';
import { escapeHtml, iconSvg, relativeTime } from '../core/utils.js';
import { renderMatrixTable } from '../ui/matrix_table.js';
import { toast } from '../ui/toast.js';

export async function mount(container) {
  const canScan = hasPermission('scans');
  let batches = [];
  let activeBatch = null;
  let pollTimer = null;

  const stopPoll = () => {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  };

  const loadList = async () => {
    const res = await api.get('/api/batch');
    batches = res.items || [];
  };

  const loadDetail = async (batchId) => {
    activeBatch = await api.get(`/api/batch/${encodeURIComponent(batchId)}`);
    if (activeBatch.status === 'running' || activeBatch.status === 'queued') {
      if (!pollTimer) {
        pollTimer = setInterval(async () => {
          try {
            activeBatch = await api.get(`/api/batch/${encodeURIComponent(batchId)}`);
            render();
            if (activeBatch.status !== 'running' && activeBatch.status !== 'queued') stopPoll();
          } catch { stopPoll(); }
        }, 2500);
      }
    } else {
      stopPoll();
    }
  };

  const render = () => {
    const items = activeBatch?.items || [];
    const avgPct = items.length > 0 ? Math.round(items.reduce((s, i) => s + Number(i.percent || 0), 0) / items.length) : 0;
    const hasFailed = items.some((i) => i.status === 'failed' || i.status === 'cancelled');

    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <h2 class="card-title mb-2">Batch Scan &amp; Compare</h2>
          <p class="small muted mb-3">Paste 2 to 10 public Git repository URLs (one per line). CodeGraph clones and analyzes them sequentially, then builds a ranked comparison matrix.</p>
          ${canScan ? `
            <div class="flex-col gap-2">
              <div class="flex gap-2" style="flex-wrap:wrap;">
                <input type="text" class="input" data-field="name" placeholder="Batch name (optional)" style="flex:1;min-width:200px;">
                <select class="input" data-field="depth" style="width:180px;">
                  <option value="latest">Latest commit only (fast)</option>
                  <option value="100" selected>Last 100 commits</option>
                  <option value="full">Full history</option>
                </select>
              </div>
              <textarea class="input" data-field="urls" rows="5" placeholder="https://github.com/owner/repo-a.git&#10;https://github.com/owner/repo-b.git" style="font-family:var(--font-mono);font-size:12.5px;"></textarea>
              <div class="flex gap-2">
                <button type="button" class="btn btn-primary btn-sm" data-action="start">${iconSvg('play', 'icon icon-sm')}<span>Start Batch Scan</span></button>
              </div>
            </div>
          ` : '<p class="small muted">Read-only role: you can view past batches and comparisons below.</p>'}
        </div>

        ${activeBatch ? `
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">${escapeHtml(activeBatch.name)}</h3>
                <p class="card-subtitle">Status: <strong>${escapeHtml(activeBatch.status)}</strong> &middot; Overall: ${avgPct}%</p>
              </div>
              <div class="flex gap-2">
                ${hasFailed && canScan ? `<button type="button" class="btn btn-sm" data-action="retry">Retry Failed</button>` : ''}
                ${activeBatch.compare ? `<a class="btn btn-sm" href="/api/batch/compare?batchId=${encodeURIComponent(activeBatch.id)}&format=csv">${iconSvg('download', 'icon icon-sm')}<span>Export CSV</span></a>` : ''}
              </div>
            </div>
            <div style="height:8px;background:var(--lavender-100);border-radius:6px;overflow:hidden;margin-bottom:14px;">
              <div style="width:${avgPct}%;height:100%;background:var(--purple-600);transition:width 0.3s;"></div>
            </div>
            <div class="table-wrap mb-4">
              <table class="table">
                <thead><tr><th>Repository</th><th>Status</th><th class="num">Progress</th><th>Error / Scan</th></tr></thead>
                <tbody>
                  ${items.map((it) => `
                    <tr>
                      <td><strong>${escapeHtml(it.display_name || it.url)}</strong><div class="xs muted">${escapeHtml(it.url)}</div></td>
                      <td><span class="pill ${it.status === 'completed' ? 'pill-success' : it.status === 'failed' ? 'pill-danger' : 'pill-info'}">${escapeHtml(it.status)}</span></td>
                      <td class="num tabular">${escapeHtml(String(it.percent || 0))}%</td>
                      <td class="xs">${it.error ? `<span style="color:#b91c1c;">${escapeHtml(it.error)}</span>` : it.scan_id ? `<a href="#/scans/${encodeURIComponent(it.scan_id)}">Open scan</a>` : '-'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
            ${activeBatch.compare ? renderMatrixTable(activeBatch.compare) : '<p class="small muted">Comparison matrix appears once at least 2 scans finish.</p>'}
          </div>
        ` : ''}

        <div class="card">
          <h3 class="card-title mb-3">Recent Batches</h3>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Name</th><th>Status</th><th>Depth</th><th>When</th><th class="num">Action</th></tr></thead>
              <tbody>
                ${batches.map((b) => `
                  <tr>
                    <td><strong>${escapeHtml(b.name)}</strong></td>
                    <td><span class="pill ${b.status === 'completed' ? 'pill-success' : b.status === 'failed' ? 'pill-danger' : 'pill-info'}">${escapeHtml(b.status)}</span></td>
                    <td>${escapeHtml(b.depth)}</td>
                    <td class="xs muted">${escapeHtml(relativeTime(b.created_at))}</td>
                    <td class="num"><button type="button" class="btn btn-sm" data-open-batch="${escapeHtml(b.id)}">Open</button></td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="muted">No batches run yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  };

  const onClick = async (ev) => {
    const openBtn = ev.target.closest('[data-open-batch]');
    if (openBtn) {
      await loadDetail(openBtn.getAttribute('data-open-batch'));
      render();
      return;
    }
    const action = ev.target.closest('[data-action]')?.getAttribute('data-action');
    if (action === 'start') {
      const name = container.querySelector('[data-field="name"]')?.value || '';
      const depth = container.querySelector('[data-field="depth"]')?.value || '100';
      const rawUrls = container.querySelector('[data-field="urls"]')?.value || '';
      const urls = rawUrls.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      try {
        const res = await api.post('/api/batch', { name, depth, urls });
        toast({ type: 'success', message: `Batch started (${res.itemCount} repos).` });
        await loadList();
        await loadDetail(res.batchId);
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    } else if (action === 'retry' && activeBatch) {
      try {
        await api.post(`/api/batch/${encodeURIComponent(activeBatch.id)}/retry`, {});
        toast({ type: 'info', message: 'Retrying failed repositories...' });
        await loadDetail(activeBatch.id);
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    }
  };

  await loadList();
  render();
  container.addEventListener('click', onClick);
  return () => {
    stopPoll();
    container.removeEventListener('click', onClick);
  };
}

