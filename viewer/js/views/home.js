// Home dashboard: hero banner, animated KPI stat cards, recent scans, activity, getting-started checklist, local scan trigger.
import { api } from '../core/api.js';
import { getState, hasPermission } from '../core/store.js';
import { animateCountUp, escapeHtml, formatNumber, iconSvg, relativeTime } from '../core/utils.js';
import { openModal } from '../ui/modal.js';
import { toast } from '../ui/toast.js';
import { renderEmptyState } from '../ui/empty_state.js';

function openLocalScanModal(navigate) {
  openModal({
    title: 'Start a local folder scan',
    contentHtml: `
      <form id="cg-scan-form" class="flex-col gap-4">
        <div class="field">
          <label class="field-label" for="cg-scan-path">Folder path on this computer</label>
          <input class="input" id="cg-scan-path" type="text" placeholder="D:\\Codes\\my-project" required />
          <span class="field-hint">CodeGraph reads source files locally and skips node_modules, .git, and build folders.</span>
        </div>
        <div class="field">
          <label class="field-label" for="cg-scan-name">Project display name (optional)</label>
          <input class="input" id="cg-scan-name" type="text" placeholder="Defaults to folder name" />
        </div>
        <div id="cg-scan-err" class="alert alert-danger hidden"></div>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn" data-modal-close>Cancel</button>
      <button type="button" class="btn btn-primary" id="cg-scan-submit">${iconSvg('play', 'icon icon-sm')}<span>Start Scan</span></button>
    `,
    onMount: (el, close) => {
      const submitBtn = el.querySelector('#cg-scan-submit');
      const errEl = el.querySelector('#cg-scan-err');
      const doStart = async () => {
        const path = el.querySelector('#cg-scan-path')?.value.trim() || '';
        const name = el.querySelector('#cg-scan-name')?.value.trim() || '';
        if (!path) {
          errEl.textContent = 'Enter a local folder path to scan.';
          errEl.classList.remove('hidden');
          return;
        }
        errEl.classList.add('hidden');
        submitBtn.disabled = true;
        try {
          const res = await api.post('/api/easy/scan-local-job', { path, name });
          close();
          toast({ type: 'success', title: 'Scan queued', message: `Tracking progress for ${res.job.title}.` });
          navigate(`/jobs/${encodeURIComponent(res.job.id)}`);
        } catch (err) {
          errEl.textContent = err?.message || 'Could not start scan.';
          errEl.classList.remove('hidden');
          submitBtn.disabled = false;
        }
      };
      submitBtn?.addEventListener('click', doStart);
      el.querySelector('#cg-scan-form')?.addEventListener('submit', (ev) => {
        ev.preventDefault();
        void doStart();
      });
    },
  });
}

export async function mount(container, { navigate }) {
  const st = getState();
  const canScan = hasPermission('scans');
  const canAudit = hasPermission('audit');

  let repos = [];
  let runs = [];
  let jobs = [];
  let auditItems = [];

  const results = await Promise.allSettled([
    api.get('/api/easy/repos'),
    api.get('/api/runs?limit=20'),
    api.get('/api/jobs?limit=10'),
    canAudit ? api.get('/api/audit?limit=8') : Promise.resolve({ items: [] }),
  ]);

  if (results[0].status === 'fulfilled') repos = results[0].value.repos || [];
  if (results[1].status === 'fulfilled') runs = results[1].value.runs || [];
  if (results[2].status === 'fulfilled') jobs = results[2].value.items || [];
  if (results[3].status === 'fulfilled') auditItems = results[3].value.items || [];

  const totalFindings = runs.reduce((sum, r) => sum + Number(r.violationCount || 0) + Number(r.cycleCount || 0), 0);
  const scoredRepos = repos.filter((r) => typeof r.lastScore === 'number');
  const avgScore = scoredRepos.length > 0 ? Math.round(scoredRepos.reduce((s, r) => s + r.lastScore, 0) / scoredRepos.length) : 0;
  const avgGrade = avgScore >= 90 ? 'A' : avgScore >= 75 ? 'B' : avgScore >= 60 ? 'C' : scoredRepos.length > 0 ? 'D' : '-';

  const firstName = (st.user?.displayName || 'there').split(/\s+/)[0];

  const recentRunsHtml =
    runs.length === 0
      ? renderEmptyState({
          illustration: 'graph',
          title: 'No scans yet',
          message: 'Run your first local folder scan to see health metrics, cycles, and findings.',
        })
      : `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Project</th><th class="num">Files</th><th class="num">Cycles</th><th class="num">Findings</th><th>When</th></tr></thead>
            <tbody>
              ${runs
                .slice(0, 6)
                .map(
                  (r) => `
                  <tr>
                    <td><strong>${escapeHtml(r.projectName)}</strong></td>
                    <td class="num">${escapeHtml(formatNumber(r.totalFiles))}</td>
                    <td class="num">${Number(r.cycleCount) > 0 ? `<span class="pill pill-danger">${escapeHtml(String(r.cycleCount))}</span>` : '<span class="pill pill-success">0</span>'}</td>
                    <td class="num">${escapeHtml(formatNumber(r.violationCount))}</td>
                    <td class="muted xs">${escapeHtml(relativeTime(r.createdAt))}</td>
                  </tr>
                `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

  const activityHtml =
    auditItems.length === 0
      ? `<div class="muted small">Recent workspace events will appear here.</div>`
      : auditItems
          .map(
            (item) => `
            <div style="display:flex;align-items:flex-start;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">
              <span class="badge">${escapeHtml(item.eventType.replace(/_/g, ' '))}</span>
              <div style="flex:1;min-width:0;">
                <div class="small">${escapeHtml(item.summary)}</div>
                <div class="xs muted">${escapeHtml(item.actorEmail || 'system')} &middot; ${escapeHtml(relativeTime(item.createdAt))}</div>
              </div>
            </div>
          `,
          )
          .join('');

  const checklist = [
    { done: true, label: 'Workspace & OWNER account created' },
    { done: repos.length > 0 || runs.length > 0, label: 'Scan your first local codebase' },
    { done: Boolean(st.workspace.logoDataUrl), label: 'Upload a workspace logo in Settings' },
    { done: jobs.some((j) => j.status === 'completed'), label: 'Watch a live background scan finish' },
  ];

  container.innerHTML = `
    <section class="hero-banner">
      <div class="hero-inner">
        <div>
          <h1>Hello, ${escapeHtml(firstName)}</h1>
          <p>Analyze local repositories, monitor complexity and cycles, and track engineering health completely offline.</p>
        </div>
        <div class="flex gap-3">
          ${canScan ? `<button type="button" class="btn btn-hero" data-action="start-scan">${iconSvg('play', 'icon icon-sm')}<span>Start a scan</span></button>` : ''}
          <a href="#/projects" class="btn" style="background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.3);">View Projects</a>
        </div>
      </div>
      <svg class="hero-wave" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
        <path fill="#ffffff" d="M0,42 C240,95 480,0 720,44 C960,88 1200,12 1440,52 L1440,90 L0,90 Z"/>
      </svg>
    </section>

    <section class="grid-stats anim-stagger">
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Projects</span>
          <span class="stat-icon-tile">${iconSvg('folder', 'icon')}</span>
        </div>
        <div class="stat-value" data-count="${escapeHtml(String(repos.length))}">0</div>
        <div class="stat-meta">Registered repositories</div>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Scans</span>
          <span class="stat-icon-tile is-blue">${iconSvg('gauge', 'icon')}</span>
        </div>
        <div class="stat-value" data-count="${escapeHtml(String(runs.length))}">0</div>
        <div class="stat-meta">Recent snapshots recorded</div>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Open Findings</span>
          <span class="stat-icon-tile is-amber">${iconSvg('alert', 'icon')}</span>
        </div>
        <div class="stat-value" data-count="${escapeHtml(String(totalFindings))}">0</div>
        <div class="stat-meta">Cycles &amp; rule violations</div>
      </div>
      <div class="stat-card">
        <div class="stat-head">
          <span class="stat-label">Average Grade</span>
          <span class="stat-icon-tile is-green">${iconSvg('shield', 'icon')}</span>
        </div>
        <div class="stat-value">${escapeHtml(avgGrade)}</div>
        <div class="stat-meta">${scoredRepos.length > 0 ? `${avgScore}/100 avg score` : 'Scan a repo to grade'}</div>
      </div>
    </section>

    <section class="grid-2 mt-6">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Recent Scans</h3>
            <p class="card-subtitle">Latest analysis snapshots stored locally.</p>
          </div>
          ${canScan ? `<button type="button" class="btn btn-sm" data-action="start-scan">${iconSvg('plus', 'icon icon-sm')}<span>New Scan</span></button>` : ''}
        </div>
        ${recentRunsHtml}
      </div>

      <div class="flex-col gap-4">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Getting Started</h3>
              <p class="card-subtitle">Quick setup checklist for your workspace.</p>
            </div>
          </div>
          <div class="flex-col gap-2">
            ${checklist
              .map(
                (c) => `
                <div class="flex items-center gap-2 small" style="color:${c.done ? 'var(--success)' : 'var(--muted)'};">
                  ${iconSvg(c.done ? 'check-circle' : 'clock', 'icon icon-sm')}
                  <span>${escapeHtml(c.label)}</span>
                </div>
              `,
              )
              .join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Recent Activity</h3>
              <p class="card-subtitle">Latest workspace audit trail entries.</p>
            </div>
            ${canAudit ? `<a href="#/settings?tab=audit" class="btn btn-ghost btn-sm">View all</a>` : ''}
          </div>
          ${activityHtml}
        </div>
      </div>
    </section>
  `;

  container.querySelectorAll('[data-count]').forEach((el) => {
    animateCountUp(el, Number(el.getAttribute('data-count') || 0));
  });

  const onClick = (ev) => {
    if (ev.target.closest('[data-action="start-scan"]')) {
      openLocalScanModal(navigate);
    }
  };
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

