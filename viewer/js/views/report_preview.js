// Framed inline preview for self-contained HTML reports with a print button.
import { escapeHtml, iconSvg } from '../core/utils.js';

export async function mount(container, { params }) {
  const reportId = params?.id || '';
  if (!reportId) {
    container.innerHTML = '<div class="card"><p class="small muted">No report selected.</p></div>';
    return;
  }
  const previewUrl = `/api/reports/${encodeURIComponent(reportId)}/preview`;
  const downloadUrl = `/api/reports/${encodeURIComponent(reportId)}/download`;

  container.innerHTML = `
    <div class="flex-col gap-3">
      <div class="card">
        <div class="card-header" style="margin-bottom:0;">
          <div>
            <h2 class="card-title">Report Preview</h2>
            <p class="card-subtitle">Offline single-file HTML report rendered inside a sandboxed frame.</p>
          </div>
          <div class="flex gap-2">
            <a href="#/reports" class="btn btn-sm">Back to Reports</a>
            <a href="${escapeHtml(downloadUrl)}" class="btn btn-sm">${iconSvg('download', 'icon icon-sm')}<span>Download</span></a>
            <button type="button" class="btn btn-primary btn-sm" data-action="print">Print</button>
          </div>
        </div>
      </div>
      <div class="card" style="padding:0;overflow:hidden;">
        <iframe id="report-preview-frame" src="${escapeHtml(previewUrl)}" style="width:100%;height:78vh;border:0;display:block;background:#fff;" title="Report Preview"></iframe>
      </div>
    </div>
  `;

  const onClick = (ev) => {
    if (!ev.target.closest('[data-action="print"]')) return;
    const frame = container.querySelector('#report-preview-frame');
    if (frame && frame.contentWindow) {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    }
  };
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

