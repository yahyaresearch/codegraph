// Collapsible, searchable file tree with grade badges and findings count.
import { escapeHtml, iconSvg } from '../core/utils.js';

export function mountFileTree(container, { files = [], activePath = '', onSelect } = {}) {
  let query = '';

  const render = () => {
    const q = query.trim().toLowerCase();
    const filtered = q ? files.filter((f) => String(f.path || '').toLowerCase().includes(q)) : files;

    const rows = filtered
      .slice(0, 400)
      .map((f) => {
        const totalAlerts = Number(f.secret_count || 0) + Number(f.risk_count || 0);
        const isActive = f.path === activePath;
        const grade = f.grade || '';
        return `
          <button type="button" data-ft-path="${escapeHtml(f.path)}"
            style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border:0;border-radius:7px;text-align:left;background:${isActive ? 'var(--lavender-100)' : 'transparent'};color:${isActive ? 'var(--purple-900)' : 'var(--ink)'};font-size:12.5px;">
            <span class="flex items-center gap-2 truncate" style="min-width:0;">
              ${iconSvg('file-code', 'icon icon-sm')}
              <span class="truncate" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>
            </span>
            <span class="flex items-center gap-1" style="flex-shrink:0;">
              ${totalAlerts > 0 ? `<span class="pill pill-danger" style="padding:1px 6px;font-size:10px;">${totalAlerts}</span>` : ''}
              ${grade ? `<span class="badge" style="padding:1px 5px;font-size:10px;">${escapeHtml(grade)}</span>` : ''}
            </span>
          </button>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="flex-col gap-2">
        <input class="input" id="ft-search" type="search" value="${escapeHtml(query)}" placeholder="Filter files..." style="padding:6px 10px;font-size:12.5px;" />
        <div style="max-height:580px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;">
          ${rows || '<div class="xs muted" style="padding:12px;">No matching files.</div>'}
        </div>
      </div>
    `;

    container.querySelector('#ft-search')?.addEventListener('input', (ev) => {
      query = ev.target.value;
      render();
    });
    container.querySelectorAll('[data-ft-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activePath = btn.getAttribute('data-ft-path');
        render();
        onSelect?.(activePath);
      });
    });
  };

  render();
}

