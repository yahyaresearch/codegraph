// Live job progress ring with SSE stream, polling fallback, stage checklist, ETA, and cancel button.
import { api } from '../core/api.js';
import { setState } from '../core/store.js';
import { escapeHtml, formatDuration, iconSvg, prefersReducedMotion } from '../core/utils.js';

const DEFAULT_STAGES = [
  { key: 'queued', label: 'Queued' },
  { key: 'discovering', label: 'Discovering source files' },
  { key: 'reading', label: 'Reading & hashing modules' },
  { key: 'analyzing', label: 'Analyzing dependency graph' },
  { key: 'grading', label: 'Computing health score & actions' },
  { key: 'completed', label: 'Completed' },
];

const RING_RADIUS = 62;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function mountJobProgress(container, { jobId, onComplete, onError, onCancel } = {}) {
  let eventSource = null;
  let pollTimer = null;
  let disposed = false;
  let currentPct = 0;

  container.innerHTML = `
    <div class="job-progress-card">
      <div class="job-ring-wrap">
        <svg class="job-ring-svg" viewBox="0 0 148 148">
          <defs>
            <linearGradient id="cg-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#4c1d95" />
              <stop offset="100%" stop-color="#a78bfa" />
            </linearGradient>
          </defs>
          <circle class="job-ring-track" cx="74" cy="74" r="${RING_RADIUS}" />
          <circle class="job-ring-fill" id="cg-jp-ring" cx="74" cy="74" r="${RING_RADIUS}"
            stroke-dasharray="${RING_CIRCUMFERENCE}" stroke-dashoffset="${RING_CIRCUMFERENCE}" />
        </svg>
        <div class="job-ring-center">
          <span class="job-ring-pct" id="cg-jp-pct">0%</span>
          <span class="job-ring-sub" id="cg-jp-status">Queued</span>
        </div>
      </div>

      <div style="text-align:center;">
        <h2 id="cg-jp-title">Preparing scan...</h2>
        <p class="small muted mt-2" id="cg-jp-message">Connecting to live progress stream...</p>
      </div>

      <div class="job-meta-bar">
        <span id="cg-jp-items">0 items</span>
        <span id="cg-jp-elapsed">Elapsed: 0 s</span>
        <span id="cg-jp-eta">ETA: calculating</span>
      </div>

      <div class="job-stages" id="cg-jp-stages"></div>

      <div class="flex gap-3" id="cg-jp-actions">
        <button type="button" class="btn btn-danger btn-sm" id="cg-jp-cancel">${iconSvg('stop', 'icon icon-sm')}<span>Cancel scan</span></button>
      </div>
    </div>
  `;

  const ringEl = container.querySelector('#cg-jp-ring');
  const pctEl = container.querySelector('#cg-jp-pct');
  const statusEl = container.querySelector('#cg-jp-status');
  const titleEl = container.querySelector('#cg-jp-title');
  const msgEl = container.querySelector('#cg-jp-message');
  const itemsEl = container.querySelector('#cg-jp-items');
  const elapsedEl = container.querySelector('#cg-jp-elapsed');
  const etaEl = container.querySelector('#cg-jp-eta');
  const stagesEl = container.querySelector('#cg-jp-stages');
  const cancelBtn = container.querySelector('#cg-jp-cancel');

  const renderStages = (stageKey, status) => {
    const activeIdx = Math.max(0, DEFAULT_STAGES.findIndex((s) => s.key === stageKey));
    stagesEl.innerHTML = DEFAULT_STAGES.map((st, idx) => {
      const done = status === 'completed' || idx < activeIdx;
      const active = !done && idx === activeIdx && status === 'running';
      const cls = done ? 'is-done' : active ? 'is-active' : '';
      const icon = done ? 'check-circle' : active ? 'refresh' : 'clock';
      return `<div class="job-stage-row ${cls}">${iconSvg(icon, 'icon icon-sm')}<span>${escapeHtml(st.label)}</span></div>`;
    }).join('');
  };

  const setRingPercent = (targetPct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(targetPct)));
    currentPct = prefersReducedMotion() ? clamped : Math.max(currentPct, clamped);
    const offset = RING_CIRCUMFERENCE - (currentPct / 100) * RING_CIRCUMFERENCE;
    ringEl?.setAttribute('stroke-dashoffset', String(offset));
    if (pctEl) pctEl.textContent = `${currentPct}%`;
  };

  const applyJobState = (job, latestMessage = '') => {
    if (disposed || !job) return;
    setState({ activeJob: job });
    setRingPercent(job.percent ?? 0);
    if (titleEl) titleEl.textContent = job.title || 'Workspace Scan';
    if (statusEl) statusEl.textContent = job.status;
    if (msgEl) msgEl.textContent = job.error || latestMessage || `Stage: ${job.stage}`;
    if (itemsEl) {
      itemsEl.textContent = job.itemsTotal > 0 ? `${job.itemsDone} of ${job.itemsTotal} files` : `${job.itemsDone} files discovered`;
    }
    if (elapsedEl && job.startedAt) {
      const endMs = job.finishedAt ? Date.parse(job.finishedAt) : Date.now();
      const sec = Math.max(0, (endMs - Date.parse(job.startedAt)) / 1000);
      elapsedEl.textContent = `Elapsed: ${formatDuration(sec)}`;
    }
    if (etaEl) {
      etaEl.textContent =
        job.status === 'completed'
          ? 'Done'
          : job.etaSeconds !== null && job.etaSeconds > 0
            ? `about ${formatDuration(job.etaSeconds)} left`
            : 'ETA: calculating';
    }
    renderStages(job.stage, job.status);

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      cancelBtn?.classList.add('hidden');
      cleanupStream();
      if (job.status === 'completed') onComplete?.(job);
      else if (job.status === 'failed') onError?.(job);
      else if (job.status === 'cancelled') onCancel?.(job);
    }
  };

  const cleanupStream = () => {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPolling = () => {
    if (pollTimer || disposed) return;
    pollTimer = setInterval(async () => {
      try {
        const data = await api.get(`/api/jobs/${encodeURIComponent(jobId)}`);
        const latest = data.events?.length ? data.events[data.events.length - 1].message : '';
        applyJobState(data.job, latest);
      } catch {
        // Keep polling gracefully on transient hiccups.
      }
    }, 1000);
  };

  cancelBtn?.addEventListener('click', async () => {
    cancelBtn.disabled = true;
    try {
      const data = await api.post(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {});
      applyJobState(data.job, 'Scan cancelled.');
    } catch {
      cancelBtn.disabled = false;
    }
  });

  if (typeof EventSource === 'function') {
    eventSource = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/stream`);
    eventSource.onmessage = (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        applyJobState(payload.job, payload.latestMessage);
      } catch {
        // Ignore malformed SSE frames.
      }
    };
    eventSource.onerror = () => {
      eventSource?.close();
      eventSource = null;
      startPolling();
    };
  } else {
    startPolling();
  }

  return () => {
    disposed = true;
    cleanupStream();
  };
}

