// Interactive dependency graph screen with layout switcher, filters, node inspector, and blast radius.
import { api } from '../core/api.js';
import { escapeHtml, formatNumber, iconSvg } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { mountGraphCanvas } from '../ui/graph_canvas.js';
import { openDrawer } from '../ui/drawer.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Run a scan to visualize module dependencies and cycles.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let layout = 'circular';
  let cyclesOnly = false;
  let hideTests = true;
  let selectedNode = null;
  let data = { modules: [], edges: [] };

  const load = async () => {
    const qs = new URLSearchParams();
    if (cyclesOnly) qs.set('cyclesOnly', '1');
    if (hideTests) qs.set('hideTests', '1');
    data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/graph?${qs.toString()}`);
  };

  const render = () => {
    const mods = data.modules || [];
    const edges = data.edges || [];
    const cycleCount = mods.filter((m) => Number(m.in_cycle) === 1).length;

    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <div class="card-header">
            <div><h2 class="card-title">Dependency Graph</h2><p class="card-subtitle">${formatNumber(mods.length)} modules &middot; ${formatNumber(edges.length)} edges &middot; ${cycleCount} in cycle</p></div>
            <div class="flex gap-2" style="flex-wrap:wrap;align-items:center;">
              <select class="select" id="gv-layout" style="width:150px;">
                <option value="circular" ${layout === 'circular' ? 'selected' : ''}>Layout: Circular</option>
                <option value="hierarchical" ${layout === 'hierarchical' ? 'selected' : ''}>Layout: Layered</option>
                <option value="grid" ${layout === 'grid' ? 'selected' : ''}>Layout: Grid</option>
              </select>
              <label class="checkbox-row"><input type="checkbox" id="gv-cycles" ${cyclesOnly ? 'checked' : ''}/><span>Cycles only</span></label>
              <label class="checkbox-row"><input type="checkbox" id="gv-notests" ${hideTests ? 'checked' : ''}/><span>Hide tests</span></label>
            </div>
          </div>
          <div id="gv-canvas"></div>
          ${selectedNode ? `
            <div class="card mt-4" style="background:var(--surface-alt);box-shadow:none;">
              <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:12px;">
                <div>
                  <strong>${escapeHtml(selectedNode.path)}</strong>
                  <div class="xs muted">Fan-in: ${selectedNode.fan_in} &middot; Fan-out: ${selectedNode.fan_out} &middot; Complexity: ${selectedNode.complexity} &middot; Grade: ${escapeHtml(selectedNode.health_grade || '-')}</div>
                </div>
                <div class="flex gap-2">
                  <button type="button" class="btn btn-sm" id="gv-blast">${iconSvg('zap', 'icon icon-sm')}<span>Blast Radius</span></button>
                  <a class="btn btn-primary btn-sm" href="#/code/${encodeURIComponent(scanId)}?path=${encodeURIComponent(selectedNode.path)}">Open Code</a>
                </div>
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    mountGraphCanvas(container.querySelector('#gv-canvas'), {
      modules: mods,
      edges,
      layout,
      onSelectNode: (mod) => { selectedNode = mod; render(); },
    });

    container.querySelector('#gv-layout')?.addEventListener('change', (ev) => { layout = ev.target.value; render(); });
    container.querySelector('#gv-cycles')?.addEventListener('change', async (ev) => { cyclesOnly = ev.target.checked; await load(); render(); });
    container.querySelector('#gv-notests')?.addEventListener('change', async (ev) => { hideTests = ev.target.checked; await load(); render(); });
    container.querySelector('#gv-blast')?.addEventListener('click', async () => {
      if (!selectedNode) return;
      try {
        const res = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/blast-radius?path=${encodeURIComponent(selectedNode.path)}`);
        openDrawer({
          title: `Blast Radius: ${selectedNode.path.split('/').pop()}`,
          contentHtml: `
            <div class="flex-col gap-3">
              <div class="alert alert-info">${escapeHtml(res.riskNote)}</div>
              <div><strong>Direct dependents (${res.direct.length})</strong><div class="xs muted mt-2">${res.direct.map((d) => `<div><code>${escapeHtml(d)}</code></div>`).join('') || 'None'}</div></div>
              <div><strong>Transitive dependents (${res.transitive.length})</strong><div class="xs muted mt-2">${res.transitive.map((d) => `<div><code>${escapeHtml(d)}</code></div>`).join('') || 'None'}</div></div>
            </div>
          `,
        });
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    });
  };

  await load();
  render();
}

