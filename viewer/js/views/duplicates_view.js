// Duplicate code groups screen showing repeated blocks and estimated line savings.
import { api } from '../core/api.js';
import { escapeHtml } from '../core/utils.js';
import { renderEmptyState } from '../ui/empty_state.js';

export async function mount(container, { params }) {
  let scanId = params?.id || '';
  if (!scanId) {
    try { const l = await api.get('/api/intake/scans?limit=1'); scanId = l.items?.[0]?.id || ''; } catch { scanId = ''; }
  }
  if (!scanId) {
    container.innerHTML = renderEmptyState({ illustration: 'database', title: 'No scan selected', message: 'Run a scan to detect duplicate code blocks.', actionLabel: 'New Scan', actionHref: '#/scan/new' });
    return;
  }

  const data = await api.get(`/api/analysis/${encodeURIComponent(scanId)}/duplicates`);
  const groups = data.groups || [];

  container.innerHTML = `
    <div class="card">
      <div class="card-header"><div><h2 class="card-title">Duplicate Code Blocks</h2><p class="card-subtitle">Repeated code regions across files detected by rolling shingle hashing.</p></div></div>
      ${groups.length === 0 ? renderEmptyState({ illustration: 'check', title: 'No duplicate blocks found', message: 'Scanned source files look clean with minimal repetition.' }) : `
        <div class="flex-col gap-3">
          ${groups.map((g) => {
            const occs = g.occurrences || [];
            const linesEach = occs[0] ? Number(occs[0].line_end) - Number(occs[0].line_start) + 1 : 0;
            const savings = Math.max(0, linesEach * (occs.length - 1));
            return `
              <div class="card" style="box-shadow:none;background:var(--surface-alt);">
                <div class="flex justify-between items-center mb-2">
                  <strong>${escapeHtml(g.groupId)} &middot; ${occs.length} copies</strong>
                  <span class="pill pill-warning">~${savings} lines savable</span>
                </div>
                <div class="flex-col gap-1 xs">
                  ${occs.map((o) => `<div><code>${escapeHtml(o.path)}:${o.line_start}-${o.line_end}</code> <span class="muted">(${o.token_count} tokens)</span></div>`).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;
}

