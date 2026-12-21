// Full-screen live job progress view wrapping mountJobProgress.
import { mountJobProgress } from '../ui/job_progress.js';
import { escapeHtml, iconSvg } from '../core/utils.js';
import { toast } from '../ui/toast.js';

export async function mount(container, { params }) {
  const jobId = params?.id || '';

  container.innerHTML = `
    <div style="max-width:680px;margin:12px auto;">
      <div class="flex justify-between items-center mb-4">
        <a href="#/home" class="btn btn-sm">${iconSvg('chevron-right', 'icon icon-sm')}<span>Back to Home</span></a>
        <span class="badge">Job ${escapeHtml(jobId)}</span>
      </div>
      <div id="cg-scan-progress-slot"></div>
      <div id="cg-scan-result-slot" class="mt-4"></div>
    </div>
  `;

  const slot = container.querySelector('#cg-scan-progress-slot');
  const resultSlot = container.querySelector('#cg-scan-result-slot');

  const cleanup = mountJobProgress(slot, {
    jobId,
    onComplete: (job) => {
      toast({ type: 'success', title: 'Scan finished', message: job.title });
      const res = job.result || {};
      resultSlot.innerHTML = `
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Scan Complete</h3>
              <p class="card-subtitle">Real metrics computed from local source files.</p>
            </div>
            ${res.grade ? `<span class="grade-badge grade-${escapeHtml(res.grade)}">${escapeHtml(res.grade)}</span>` : ''}
          </div>
          <div class="grid-3">
            <div><div class="xs muted">Files Scanned</div><strong>${escapeHtml(String(res.totalFiles ?? 0))}</strong></div>
            <div><div class="xs muted">Total Lines</div><strong>${escapeHtml(String(res.totalLines ?? 0))}</strong></div>
            <div><div class="xs muted">Health Score</div><strong>${escapeHtml(String(res.score ?? '-'))}/100</strong></div>
          </div>
          <div class="flex gap-2 mt-4">
            <a href="#/projects" class="btn btn-primary btn-sm">View Projects</a>
            <a href="#/home" class="btn btn-sm">Back to Dashboard</a>
          </div>
        </div>
      `;
    },
    onError: (job) => {
      toast({ type: 'danger', title: 'Scan failed', message: job.error || 'Unknown error' });
    },
    onCancel: () => {
      toast({ type: 'warning', message: 'Scan was cancelled.' });
    },
  });

  return cleanup;
}

