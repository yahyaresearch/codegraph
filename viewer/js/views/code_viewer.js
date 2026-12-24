// Split-pane Code Viewer with searchable file tree on left and annotated code view on right.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderCodeView } from '../ui/code_view.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { mountFileTree } from '../ui/file_tree.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { params, query }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'folder', title: 'No scan selected', message: 'Run a scan to browse annotated source files.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const treeData = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/file-tree`);
  const files = treeData.items || [];
  let activePath = query?.get('path') || files[0]?.path || '';

  container.innerHTML = `
    <div style="display:grid;grid-template-columns:280px minmax(0,1fr);gap:16px;align-items:start;">
      <div class="card" style="padding:14px;">
        <h3 class="small mb-2" style="font-weight:700;">Files (${files.length})</h3>
        <div id="cv-tree"></div>
      </div>
      <div class="flex-col gap-3">
        <div class="card" style="padding:14px;" id="cv-header"></div>
        <div id="cv-pane"></div>
      </div>
    </div>
  `;

  const loadFile = async (relPath) => {
    if (!relPath) return;
    activePath = relPath;
    const header = container.querySelector('#cv-header');
    const pane = container.querySelector('#cv-pane');
    pane.innerHTML = `<div class="skeleton skeleton-card" style="height:360px;"></div>`;
    try {
      const res = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/file-content?path=${encodeURIComponent(relPath)}`);
      const mod = res.module || {};
      const health = res.health || {};
      const ann = res.annotations || { comments: [], secrets: [], risks: [] };
      header.innerHTML = `
        <div class="flex justify-between items-center" style="flex-wrap:wrap;gap:8px;">
          <div>
            <strong>${escapeHtml(relPath)}</strong>
            <div class="xs muted">${mod.loc ?? '-'} lines &middot; Complexity ${mod.complexity ?? '-'} &middot; Fan-in ${mod.fan_in ?? '-'} / out ${mod.fan_out ?? '-'}</div>
          </div>
          <div class="flex gap-2">
            ${health.grade ? `<span class="grade-badge grade-${escapeHtml(health.grade)}">${escapeHtml(health.grade)}</span>` : ''}
            <span class="pill pill-danger">${ann.secrets.length} secrets</span>
            <span class="pill pill-warning">${ann.risks.length} risks</span>
          </div>
        </div>
      `;
      pane.innerHTML = renderCodeView({ content: res.content, filePath: relPath, annotations: ann });
      pane.querySelector('[data-cv-copy]')?.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(res.content); toast({ type: 'success', message: 'Copied file content.' }); } catch { /* ignore */ }
      });
    } catch (err) {
      pane.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    }
  };

  mountFileTree(container.querySelector('#cv-tree'), {
    files,
    activePath,
    onSelect: (p) => void loadFile(p),
  });

  if (activePath) await loadFile(activePath);
}

