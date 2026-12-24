// Reports Center: generate PDF, single-file HTML, CSV ZIP, SARIF, Markdown, executive/80mm PDF, and SVG badges.
import { api } from '../core/api.js';
import { escapeHtml, formatBytes, formatDate, iconSvg } from '../core/utils.js';
import { confirmDialog } from '../ui/confirm.js';
import { toast } from '../ui/toast.js';

const FORMAT_LABELS = {
  pdf: 'Full Audit Report (PDF A4)',
  'pdf-executive': 'Executive Summary (PDF 1-Pager)',
  'pdf-receipt': 'Receipt Summary (PDF 80mm)',
  html: 'Interactive Single-File Report (HTML)',
  'csv-zip': 'All Data Tables (CSV Bundle ZIP)',
  sarif: 'Security & Architecture Log (SARIF v2.1.0)',
  markdown: 'Checklist Summary (Markdown)',
  'badge-grade': 'Quality Grade Badge (SVG)',
  'badge-health': 'Health Score Badge (SVG)',
  'badge-secrets': 'Secrets Check Badge (SVG)',
};

export async function mount(container, { params }) {
  const [scansRes, optsRes, listRes] = await Promise.all([
    api.get('/api/intake/scans?limit=50'),
    api.get('/api/reports/options'),
    api.get('/api/reports'),
  ]);
  const scans = scansRes.items || [];
  let reports = listRes.items || [];
  let selectedScanId = params?.id || scans[0]?.id || '';
  let selectedFormat = 'pdf';
  let orgName = optsRes.settings?.organization_name || '';
  let maskSecrets = optsRes.settings?.mask_secrets_default !== '0';

  const reload = async () => {
    const r = await api.get('/api/reports');
    reports = r.items || [];
  };

  const render = () => {
    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <h2 class="card-title mb-2">Reports Center</h2>
          <p class="small muted mb-3">Generate offline, shareable reports from any completed scan. No external services or network calls required.</p>
          <div class="grid-3 gap-3">
            <div>
              <label class="xs muted">Scan</label>
              <select class="input" data-field="scanId" style="width:100%;">
                ${scans.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === selectedScanId ? 'selected' : ''}>${escapeHtml(s.title)}</option>`).join('') || '<option value="">No scans yet</option>'}
              </select>
            </div>
            <div>
              <label class="xs muted">Format</label>
              <select class="input" data-field="format" style="width:100%;">
                ${Object.entries(FORMAT_LABELS).map(([k, lbl]) => `<option value="${escapeHtml(k)}" ${k === selectedFormat ? 'selected' : ''}>${escapeHtml(lbl)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="xs muted">Organization Name (optional)</label>
              <input type="text" class="input" data-field="orgName" value="${escapeHtml(orgName)}" placeholder="Shown on report header" style="width:100%;">
            </div>
          </div>
          <div class="flex items-center justify-between mt-3" style="flex-wrap:wrap;gap:10px;">
            <label class="flex items-center gap-2 small">
              <input type="checkbox" data-field="maskSecrets" ${maskSecrets ? 'checked' : ''}>
              <span>Include masked secrets (never raw values)</span>
            </label>
            <button type="button" class="btn btn-primary btn-sm" data-action="generate" ${!selectedScanId ? 'disabled' : ''}>${iconSvg('file-code', 'icon icon-sm')}<span>Generate Report</span></button>
          </div>
        </div>

        <div class="card">
          <h3 class="card-title mb-3">Generated Reports (${reports.length})</h3>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Filename</th><th>Format</th><th class="num">Size</th><th>Created</th><th class="num">Actions</th></tr></thead>
              <tbody>
                ${reports.map((r) => `
                  <tr>
                    <td><strong>${escapeHtml(r.filename)}</strong></td>
                    <td><span class="badge">${escapeHtml(r.format)}</span></td>
                    <td class="num xs tabular">${escapeHtml(formatBytes(r.size || 0))}</td>
                    <td class="xs muted">${escapeHtml(formatDate(r.createdAt))}</td>
                    <td class="num">
                      <div class="flex gap-2" style="justify-content:flex-end;">
                        ${r.format === 'html' ? `<a href="#/reports/preview/${encodeURIComponent(r.id)}" class="btn btn-sm">Preview</a>` : ''}
                        <a href="/api/reports/${encodeURIComponent(r.id)}/download" class="btn btn-sm btn-primary">Download</a>
                        <button type="button" class="btn btn-sm" data-regen="${escapeHtml(r.id)}">Regen</button>
                        <button type="button" class="btn btn-sm btn-danger" data-del="${escapeHtml(r.id)}" aria-label="Delete report">${iconSvg('trash', 'icon icon-sm')}</button>
                      </div>
                    </td>
                  </tr>
                `).join('') || '<tr><td colspan="5" class="muted">No reports generated yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  };

  const onChange = (ev) => {
    const f = ev.target.getAttribute('data-field');
    if (f === 'scanId') selectedScanId = ev.target.value;
    if (f === 'format') selectedFormat = ev.target.value;
    if (f === 'orgName') orgName = ev.target.value;
    if (f === 'maskSecrets') maskSecrets = ev.target.checked;
  };

  const onClick = async (ev) => {
    if (ev.target.closest('[data-action="generate"]')) {
      try {
        await api.post('/api/reports', { scanId: selectedScanId, format: selectedFormat, orgName, maskSecrets });
        toast({ type: 'success', message: 'Report generated and saved.' });
        await reload();
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
      return;
    }
    const regenBtn = ev.target.closest('[data-regen]');
    if (regenBtn) {
      try {
        await api.post(`/api/reports/${encodeURIComponent(regenBtn.getAttribute('data-regen'))}/regenerate`, {});
        toast({ type: 'success', message: 'Report regenerated.' });
        await reload();
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
      return;
    }
    const delBtn = ev.target.closest('[data-del]');
    if (delBtn) {
      const ok = await confirmDialog({ title: 'Delete report?', message: 'Removes this report file permanently.', confirmLabel: 'Delete', danger: true });
      if (!ok) return;
      try {
        await api.del(`/api/reports/${encodeURIComponent(delBtn.getAttribute('data-del'))}`);
        await reload();
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    }
  };

  render();
  container.addEventListener('change', onChange);
  container.addEventListener('click', onClick);
  return () => {
    container.removeEventListener('change', onChange);
    container.removeEventListener('click', onClick);
  };
}

