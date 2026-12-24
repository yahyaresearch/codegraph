// Local Git overview: repo summary, momentum badge, contributor donut, monthly commits chart, git health checklist, and shallow-clone unshallow button.
import { api } from '../core/api.js';
import { hasPermission } from '../core/store.js';
import { escapeHtml, formatDate, formatNumber, iconSvg } from '../core/utils.js';
import { renderDonutChart } from '../ui/donut_chart.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { renderLineChart } from '../ui/line_chart.js';
import { toast } from '../ui/toast.js';

const MOMENTUM_PILL = {
  growing: 'pill-success',
  steady: 'pill-info',
  slowing: 'pill-warning',
  stalled: 'pill-danger',
  unknown: 'pill-info',
};

export async function mount(container, { params, navigate }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({
      illustration: 'graph',
      title: 'No scan selected',
      message: 'Scan a Git repository or local folder with a .git directory to view local commit history.',
      actionLabel: 'New Scan',
      actionHref: '#/scan/new',
    });
    return;
  }

  const data = await api.get(`/api/git/${encodeURIComponent(scanId)}/overview`);
  if (!data.available) {
    container.innerHTML = renderEmptyState({
      illustration: 'graph',
      title: 'No local Git history available',
      message: 'This scan came from pasted code, a ZIP archive, or a folder without a .git directory. Stars, forks, issues and pull requests are not available offline.',
      actionLabel: 'New Scan',
      actionHref: '#/scan/new',
    });
    return;
  }

  const repo = data.repo;
  const summary = repo.summary || {};
  const canWrite = hasPermission('scans');
  const donutData = (data.topAuthors || []).map((a) => ({ label: a.name, value: Number(a.commits || 0) }));
  const monthlyPoints = (data.monthly || []).map((m) => ({ label: m.period, value: Number(m.commits || 0) }));
  const checks = repo.healthChecks || [];

  container.innerHTML = `
    <div class="flex-col gap-4">
      ${repo.isShallow ? `
        <div class="card" style="border-color:var(--purple-300);background:var(--lavender-50);">
          <div class="flex items-center justify-between gap-3" style="flex-wrap:wrap;">
            <div>
              <strong>Shallow clone detected</strong>
              <div class="small muted">Only the latest cloned commits were analyzed. Fetch full history to compute accurate contributor streaks and momentum.</div>
            </div>
            ${canWrite ? `<button type="button" class="btn btn-primary btn-sm" data-action="deepen">${iconSvg('refresh', 'icon icon-sm')}<span>Get full history</span></button>` : ''}
          </div>
        </div>
      ` : ''}

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Local Git Insights</h2>
            <p class="card-subtitle">Branch <code>${escapeHtml(repo.defaultBranch)}</code> &middot; HEAD <code>${escapeHtml((repo.headSha || '').slice(0, 7))}</code> &middot; Timezone ${escapeHtml(repo.primaryTimezone || '+0000')}</p>
          </div>
          <div class="flex gap-2" style="flex-wrap:wrap;">
            <span class="pill ${MOMENTUM_PILL[repo.momentum] || 'pill-info'}">Momentum: ${escapeHtml(repo.momentum)}</span>
            ${canWrite ? `<button type="button" class="btn btn-sm" data-action="recollect">${iconSvg('refresh', 'icon icon-sm')}<span>Refresh History</span></button>` : ''}
          </div>
        </div>
        <p class="small muted">${escapeHtml(repo.momentumReason || '')}</p>
        <div class="xs muted mt-2">Local Git CLI only. Stars, forks, issues and pull requests are <strong>Not available offline</strong>.</div>
      </div>

      <div class="grid-stats anim-stagger">
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Commits</span><span class="stat-icon-tile">${iconSvg('git-branch', 'icon')}</span></div><div class="stat-value tabular">${escapeHtml(formatNumber(repo.commitCount))}</div></div>
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Contributors</span><span class="stat-icon-tile is-blue">${iconSvg('users', 'icon')}</span></div><div class="stat-value tabular">${escapeHtml(formatNumber(repo.authorCount))}</div></div>
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Bus Factor</span><span class="stat-icon-tile is-amber">${iconSvg('shield', 'icon')}</span></div><div class="stat-value tabular">${escapeHtml(String(repo.busFactor))}</div></div>
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Branches / Tags</span><span class="stat-icon-tile is-green">${iconSvg('tag', 'icon')}</span></div><div class="stat-value tabular">${escapeHtml(String(repo.branchCount))} / ${escapeHtml(String(repo.tagCount))}</div></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Commits per Month</h3><a href="#/git/activity" class="btn btn-sm">Activity</a></div>
          ${renderLineChart(monthlyPoints, { emptyText: 'No monthly commit history available.' })}
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Top Contributors</h3><a href="#/git/contributors" class="btn btn-sm">View all</a></div>
          ${renderDonutChart(donutData, { centerLabel: 'Commits', emptyText: 'No contributors found.' })}
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3 class="card-title mb-3">Repository Health Checklist</h3>
          <div class="flex-col gap-2">
            ${checks.map((c) => `
              <div class="flex items-start justify-between gap-2 small" style="padding:7px 0;border-bottom:1px solid var(--border);">
                <div>
                  <strong>${escapeHtml(c.label)}</strong>
                  <div class="xs muted">${escapeHtml(c.detail)}</div>
                </div>
                <span class="pill ${c.status === 'pass' ? 'pill-success' : c.status === 'warn' ? 'pill-warning' : 'pill-danger'}">${escapeHtml(c.status)}</span>
              </div>
            `).join('') || '<p class="small muted">No checks recorded.</p>'}
          </div>
        </div>
        <div class="card">
          <h3 class="card-title mb-3">History Span &amp; Releases</h3>
          <div class="flex-col gap-2 small">
            <div><span class="muted">First commit:</span> <strong>${repo.firstCommitAt ? escapeHtml(formatDate(repo.firstCommitAt)) : '-'}</strong></div>
            <div><span class="muted">Latest commit:</span> <strong>${repo.lastCommitAt ? escapeHtml(formatDate(repo.lastCommitAt)) : '-'}</strong></div>
            <div><span class="muted">Commits (last 90d):</span> <strong>${escapeHtml(formatNumber(summary.commitsLast90Days || 0))}</strong></div>
            <div><span class="muted">Avg weekly pace (12w):</span> <strong>${escapeHtml(String(summary.avgWeeklyCommits ?? 0))}</strong></div>
            <div><span class="muted">Release cadence:</span> <strong>${summary.releaseCadenceDays ? `Every ${escapeHtml(String(summary.releaseCadenceDays))} days` : 'No tag cadence'}</strong></div>
          </div>
          <div class="flex gap-2 mt-3" style="flex-wrap:wrap;">
            <a href="#/git/bus-factor" class="btn btn-sm">Bus Factor</a>
            <a href="#/git/branches" class="btn btn-sm">Branches &amp; Compare</a>
            <a href="#/git/commits" class="btn btn-sm">Browse Commits</a>
          </div>
        </div>
      </div>
    </div>
  `;

  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    if (action === 'deepen' || action === 'recollect') {
      try {
        const res = await api.post(`/api/git/${encodeURIComponent(scanId)}/${action}`, { mode: 'full' });
        toast({ type: 'info', message: action === 'deepen' ? 'Fetching full history...' : 'Refreshing Git insights...' });
        navigate(`/jobs/${encodeURIComponent(res.jobId)}`);
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    }
  };

  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

