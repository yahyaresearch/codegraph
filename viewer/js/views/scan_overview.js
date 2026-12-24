// Scan overview: repo facts card, stat cards, SVG language/tag/secret/risk charts, README preview, biggest files.
import { api } from '../core/api.js';
import { animateCountUp, escapeHtml, formatBytes, formatDate, formatNumber, iconSvg } from '../core/utils.js';
import { renderBarChart } from '../ui/bar_chart.js';
import { renderDonutChart } from '../ui/donut_chart.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { renderGradeGauge } from '../ui/gauge.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch {
      scanId = '';
    }
  }

  if (!scanId) {
    container.innerHTML = renderEmptyState({
      illustration: 'graph',
      title: 'No completed scan selected',
      message: 'Run a scan first to inspect language breakdown, comments, secrets, and risks.',
      actionLabel: 'New Scan',
      actionHref: '#/scan/new',
    });
    return;
  }

  const [data, healthRes, actionsRes, cyclesRes, deadRes, dupRes] = await Promise.all([
    api.get(`/api/scans/${encodeURIComponent(scanId)}/summary`),
    api.get(`/api/analysis/${encodeURIComponent(scanId)}/health`).catch(() => null),
    api.get(`/api/analysis/${encodeURIComponent(scanId)}/actions`).catch(() => null),
    api.get(`/api/analysis/${encodeURIComponent(scanId)}/cycles`).catch(() => null),
    api.get(`/api/analysis/${encodeURIComponent(scanId)}/dead-code?limit=1`).catch(() => null),
    api.get(`/api/analysis/${encodeURIComponent(scanId)}/duplicates`).catch(() => null),
  ]);
  const scan = data.scan || {};
  const summary = data.summary || {};
  const langs = Object.entries(summary.languages || {})
    .map(([lang, info]) => ({ label: lang, value: Number(info.lines || 0) }))
    .sort((a, b) => b.value - a.value);

  const tags = Object.entries(summary.tags || {}).map(([tag, count]) => ({ label: tag, value: Number(count) }));
  const totalTags = tags.reduce((s, t) => s + t.value, 0);
  const secretsBySev = summary.secretsBySeverity || {};
  const totalSecrets = Object.values(secretsBySev).reduce((s, v) => s + Number(v || 0), 0);
  const risksByCat = Object.entries(summary.risksByCategory || {}).map(([cat, count]) => ({ label: cat, value: Number(count) }));
  const totalRisks = risksByCat.reduce((s, r) => s + r.value, 0);

  const projectHealth = healthRes?.project || null;
  const topActions = (actionsRes?.items || []).slice(0, 5);
  const cycleCount = (cyclesRes?.items || []).length;
  const deadCount = Number(deadRes?.total || 0);
  const dupGroups = dupRes?.groups || [];
  const dupLines = dupGroups.reduce((acc, g) => {
    const occs = g.occurrences || [];
    if (occs.length < 2) return acc;
    const span = occs.slice(1).reduce((s, o) => s + Math.max(0, Number(o.line_end || 0) - Number(o.line_start || 0) + 1), 0);
    return acc + span;
  }, 0);
  const totalLines = Number(summary.totalLines || 0);
  const dupPct = totalLines > 0 ? Math.min(100, (dupLines / totalLines) * 100).toFixed(1) : '0.0';

  container.innerHTML = `
    <div class="flex-col gap-4">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${escapeHtml(scan.title || 'Scan Overview')}</h2>
            <p class="card-subtitle">${escapeHtml(scan.sourceKind || '')} &middot; ${escapeHtml(scan.sourceOrigin || '')}</p>
          </div>
          <div class="flex gap-2" style="flex-wrap:wrap;">
            <a href="#/code/${encodeURIComponent(scanId)}" class="btn btn-sm btn-primary">${iconSvg('code', 'icon icon-sm')}<span>Code Viewer</span></a>
            <a href="#/health" class="btn btn-sm">${iconSvg('shield', 'icon icon-sm')}<span>Health</span></a>
            <a href="#/actions" class="btn btn-sm">${iconSvg('check-circle', 'icon icon-sm')}<span>Fix First</span></a>
            <a href="#/graph" class="btn btn-sm">${iconSvg('graph', 'icon icon-sm')}<span>Graph</span></a>
            <a href="#/scans/${encodeURIComponent(scanId)}/comments" class="btn btn-sm">${iconSvg('file-code', 'icon icon-sm')}<span>Comments</span></a>
            <a href="#/scans/${encodeURIComponent(scanId)}/secrets" class="btn btn-sm">${iconSvg('key', 'icon icon-sm')}<span>Secrets (${totalSecrets})</span></a>
            <a href="#/scans/${encodeURIComponent(scanId)}/risks" class="btn btn-sm">${iconSvg('alert', 'icon icon-sm')}<span>Risks (${totalRisks})</span></a>
          </div>
        </div>
        <div class="grid-3 small">
          <div><span class="muted">License:</span> <strong>${escapeHtml(summary.licenseDetected || 'None')}</strong></div>
          <div><span class="muted">Archive Size:</span> <strong>${escapeHtml(formatBytes(summary.totalBytes || 0))}</strong></div>
          <div><span class="muted">Test / Source Ratio:</span> <strong>${escapeHtml(String(summary.testToSourceRatio ?? 0))}</strong></div>
          <div><span class="muted">Comment Density:</span> <strong>${escapeHtml(String(summary.commentDensityPct ?? 0))}%</strong></div>
          <div><span class="muted">Oldest File:</span> <strong>${summary.oldestMtimeMs ? escapeHtml(formatDate(new Date(summary.oldestMtimeMs).toISOString())) : '-'}</strong></div>
          <div><span class="muted">Scanned At:</span> <strong>${escapeHtml(formatDate(scan.finishedAt || scan.createdAt))}</strong></div>
        </div>
      </div>

      <div class="grid-stats anim-stagger">
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Files</span><span class="stat-icon-tile">${iconSvg('file', 'icon')}</span></div><div class="stat-value" data-count="${escapeHtml(String(summary.totalFiles || 0))}">0</div></div>
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Total Lines</span><span class="stat-icon-tile is-blue">${iconSvg('code', 'icon')}</span></div><div class="stat-value" data-count="${escapeHtml(String(totalLines))}">0</div></div>
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Action Tags</span><span class="stat-icon-tile is-amber">${iconSvg('clock', 'icon')}</span></div><div class="stat-value" data-count="${escapeHtml(String(totalTags))}">0</div></div>
        <div class="stat-card"><div class="stat-head"><span class="stat-label">Secrets / Risks</span><span class="stat-icon-tile is-green">${iconSvg('shield', 'icon')}</span></div><div class="stat-value">${totalSecrets} / ${totalRisks}</div></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Health &amp; Structure</h3>
            <div class="flex gap-2">
              <a href="#/cycles" class="badge">${escapeHtml(String(cycleCount))} Cycles</a>
              <a href="#/dead-code" class="badge">${escapeHtml(String(deadCount))} Dead Code</a>
              <a href="#/duplicates" class="badge">${escapeHtml(dupPct)}% Dup</a>
            </div>
          </div>
          <div class="flex items-center gap-4" style="flex-wrap:wrap;">
            ${
              projectHealth
                ? renderGradeGauge({ score: projectHealth.score, grade: projectHealth.grade, label: 'Project Health', size: 132 })
                : '<p class="small muted">Health score not computed for this scan yet.</p>'
            }
            <div class="flex-col gap-2" style="flex:1;min-width:200px;">
              ${(projectHealth?.factors || [])
                .slice(0, 4)
                .map(
                  (f) => `
                  <div class="flex items-center justify-between small">
                    <span class="muted">${escapeHtml(f.label || f.key || 'Factor')}</span>
                    <strong class="tabular">${escapeHtml(String(f.score ?? 0))}/100</strong>
                  </div>`,
                )
                .join('') || '<span class="small muted">Run a fresh scan to compute factor breakdowns.</span>'}
              <div class="flex gap-2 mt-2" style="flex-wrap:wrap;">
                <a href="#/dependencies" class="btn btn-sm">${iconSvg('database', 'icon icon-sm')}<span>Dependencies</span></a>
                <a href="#/git" class="btn btn-sm">${iconSvg('git-branch', 'icon icon-sm')}<span>Git Insights</span></a>
                <a href="#/reports" class="btn btn-sm">${iconSvg('file-code', 'icon icon-sm')}<span>Reports</span></a>
                <a href="#/compare" class="btn btn-sm">${iconSvg('sliders', 'icon icon-sm')}<span>Compare</span></a>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Top 5 Fix First</h3>
            <a href="#/actions" class="btn btn-sm">View all</a>
          </div>
          ${
            topActions.length === 0
              ? '<p class="small muted">No prioritized actions for this scan.</p>'
              : `<div class="flex-col gap-2">
                  ${topActions
                    .map(
                      (a) => `
                      <div class="flex items-start justify-between gap-2 small" style="padding:8px 0;border-bottom:1px solid var(--border);">
                        <div>
                          <strong>${escapeHtml(a.title || '')}</strong>
                          <div class="xs muted">${escapeHtml(a.reason || '')}</div>
                        </div>
                        <span class="badge">${escapeHtml(a.effort || '')} &middot; P${escapeHtml(String(a.impact ?? ''))}</span>
                      </div>`,
                    )
                    .join('')}
                </div>`
          }
        </div>
      </div>

      <div class="grid-2">
        <div class="card"><h3 class="card-title mb-3">Languages by Lines</h3>${renderBarChart(langs, { emptyText: 'No source lines counted.' })}</div>
        <div class="card"><h3 class="card-title mb-3">Risks by Category</h3>${renderDonutChart(risksByCat, { centerLabel: 'Risks', emptyText: 'No risks detected.' })}</div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h3 class="card-title mb-3">Biggest Files</h3>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>File</th><th>Lang</th><th class="num">Lines</th></tr></thead>
              <tbody>
                ${(summary.biggestFiles || []).map((f) => `<tr><td class="truncate" style="max-width:260px;"><code>${escapeHtml(f.path)}</code></td><td>${escapeHtml(f.language)}</td><td class="num">${escapeHtml(formatNumber(f.lines))}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No files.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <h3 class="card-title mb-3">README Preview</h3>
          <pre class="small muted" style="white-space:pre-wrap;max-height:280px;overflow:auto;font-family:var(--font-mono);">${escapeHtml(summary.readmePreview || 'No README found in repository.')}</pre>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-count]').forEach((el) => {
    animateCountUp(el, Number(el.getAttribute('data-count') || 0));
  });
}

