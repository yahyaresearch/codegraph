// "Fix These First" ranked action planner with Quick Wins and Big Wins columns.
import { api } from '../core/api.js';
import { escapeHtml, iconSvg } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'check', title: 'No actions yet', message: 'Run a scan to generate a ranked Fix These First checklist.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let items = [];
  const load = async () => {
    const data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/actions`);
    items = data.items || [];
  };

  const renderCard = (a) => `
    <div class="card" style="padding:14px;opacity:${a.status === 'done' || a.status === 'skipped' ? '0.62' : '1'};">
      <div class="flex justify-between items-center gap-2 mb-2">
        <span class="badge">#${a.rank}</span>
        <div class="flex gap-1">
          <span class="pill pill-info">Effort ${escapeHtml(a.effort)}</span>
          <span class="pill pill-warning">Impact ${escapeHtml(String(a.impact))}/5</span>
        </div>
      </div>
      <h4 style="font-size:0.95rem;margin-bottom:6px;">${escapeHtml(a.title)}</h4>
      <p class="xs muted mb-3">${escapeHtml(a.reason)}</p>
      ${a.targets?.length ? `<div class="xs mb-3">${a.targets.slice(0, 4).map((t) => `<div><code>${escapeHtml(t)}</code></div>`).join('')}</div>` : ''}
      <div class="flex gap-2">
        <button type="button" class="btn btn-sm ${a.status === 'done' ? 'btn-primary' : ''}" data-act-status="done" data-act-id="${a.id}">${iconSvg('check', 'icon icon-sm')}<span>${a.status === 'done' ? 'Done' : 'Mark Done'}</span></button>
        <button type="button" class="btn btn-sm btn-ghost" data-act-status="${a.status === 'skipped' ? 'open' : 'skipped'}" data-act-id="${a.id}">${a.status === 'skipped' ? 'Reopen' : 'Skip'}</button>
      </div>
    </div>
  `;

  const render = () => {
    const doneCount = items.filter((a) => a.status === 'done').length;
    const quick = items.filter((a) => a.bucket === 'quick_win');
    const big = items.filter((a) => a.bucket !== 'quick_win');

    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <div class="card-header" style="margin-bottom:0;">
            <div><h2 class="card-title">Fix These First</h2><p class="card-subtitle">Rule-based priority queue sorted by impact over effort. ${doneCount} of ${items.length} done.</p></div>
            <button type="button" class="btn btn-sm" id="act-export-md">${iconSvg('download', 'icon icon-sm')}<span>Export Checklist (.md)</span></button>
          </div>
        </div>
        <div class="grid-2">
          <div class="flex-col gap-3">
            <h3>Quick Wins (${quick.length})</h3>
            ${quick.map(renderCard).join('') || '<div class="muted small">No quick wins flagged.</div>'}
          </div>
          <div class="flex-col gap-3">
            <h3>Big Wins &amp; Backlog (${big.length})</h3>
            ${big.map(renderCard).join('') || '<div class="muted small">No big refactors flagged.</div>'}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#act-export-md')?.addEventListener('click', () => {
      const md = items.map((a) => `- [${a.status === 'done' ? 'x' : ' '}] **${a.title}** (Effort ${a.effort}, Impact ${a.impact}/5) — ${a.reason}`).join('\n');
      const blob = new Blob([`# Fix These First Checklist\n\n${md}\n`], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `fix-first-${scanId}.md`;
      link.click();
      URL.revokeObjectURL(url);
    });
  };

  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-act-status]');
    if (!btn) return;
    const id = btn.getAttribute('data-act-id');
    const status = btn.getAttribute('data-act-status');
    try {
      await api.patch(`/api/analysis/${encodeURIComponent(scanId)}/actions/${id}`, { status });
      const target = items.find((x) => String(x.id) === String(id));
      if (target) target.status = status;
      render();
      toast({ type: 'success', message: `Action marked ${status}.` });
    } catch (err) {
      toast({ type: 'danger', message: err.message });
    }
  };

  await load();
  render();
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

