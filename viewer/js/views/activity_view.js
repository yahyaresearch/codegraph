// Activity trends: daily calendar grid, weekly/monthly line chart, weekday x hour heatmap, and timezone switch.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { renderDailyCalendarGrid, renderWeekdayHourHeatmap } from '../ui/heatmap.js';
import { renderLineChart } from '../ui/line_chart.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try {
      const list = await api.get('/api/intake/scans?limit=1');
      scanId = list.items?.[0]?.id || '';
    } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'graph', title: 'No scan selected', message: 'Select a scan with local Git history to view activity.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  let tzMode = 'utc';
  const [activity, heatmap] = await Promise.all([
    api.get(`/api/git/${encodeURIComponent(scanId)}/activity`),
    api.get(`/api/git/${encodeURIComponent(scanId)}/heatmap?tz=${tzMode}`),
  ]);

  const daily = activity.daily || [];
  const monthlyMap = new Map();
  for (const d of daily) {
    const key = String(d.day || '').slice(0, 7);
    monthlyMap.set(key, (monthlyMap.get(key) || 0) + Number(d.commits || 0));
  }
  const monthlyPoints = [...monthlyMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, value]) => ({ label, value }));

  let currentHeatmap = heatmap;
  const render = () => {
    container.innerHTML = `
      <div class="flex-col gap-4">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Commit Activity</h2>
              <p class="card-subtitle">${escapeHtml(activity.momentumReason || 'Commit cadence over time.')}</p>
            </div>
            <span class="pill pill-info">Momentum: ${escapeHtml(activity.momentum || 'unknown')}</span>
          </div>
          <h3 class="small muted mb-2">Daily Calendar (Last 52 Weeks)</h3>
          ${renderDailyCalendarGrid(daily, { weeks: 52 })}
        </div>

        <div class="card">
          <h3 class="card-title mb-3">Monthly Commit Volume</h3>
          ${renderLineChart(monthlyPoints, { emptyText: 'No daily activity recorded yet.' })}
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Weekday &times; Hour Heatmap</h3>
            <div class="flex gap-2">
              <button type="button" class="btn btn-sm ${tzMode === 'utc' ? 'btn-primary' : ''}" data-tz="utc">UTC</button>
              <button type="button" class="btn btn-sm ${tzMode === 'local' ? 'btn-primary' : ''}" data-tz="local">Repo TZ (${escapeHtml(currentHeatmap.primaryTimezone || '+0000')})</button>
            </div>
          </div>
          ${renderWeekdayHourHeatmap(currentHeatmap.cells || [], { tzLabel: tzMode === 'utc' ? 'UTC' : currentHeatmap.primaryTimezone })}
        </div>
      </div>
    `;
  };

  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-tz]');
    if (!btn) return;
    tzMode = btn.getAttribute('data-tz') || 'utc';
    currentHeatmap = await api.get(`/api/git/${encodeURIComponent(scanId)}/heatmap?tz=${tzMode}`);
    render();
  };

  render();
  container.addEventListener('click', onClick);
  return () => container.removeEventListener('click', onClick);
}

