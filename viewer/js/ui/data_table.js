// Reusable SaaS data table with sort, column visibility, pagination, empty state, and CSV export.
import { escapeHtml, iconSvg } from '../core/utils.js';
import { renderEmptyState } from './empty_state.js';

function csvCell(val) {
  let text = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function exportRowsToCsv(filename, columns, rows) {
  const header = columns.map((c) => csvCell(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => csvCell(typeof c.exportValue === 'function' ? c.exportValue(r) : r[c.key])).join(','));
  const content = `\uFEFF${[header, ...body].join('\r\n')}`;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function mountDataTable(container, {
  columns = [],
  rows = [],
  total = null,
  limit = 50,
  offset = 0,
  emptyTitle = 'No records found',
  emptyMessage = 'Try adjusting your filters.',
  exportFilename = 'export.csv',
  onPage,
  onRowClick,
} = {}) {
  let sortKey = null;
  let sortDir = 'asc';
  const visibleCols = new Set(columns.map((c) => c.key));

  const render = () => {
    const activeCols = columns.filter((c) => visibleCols.has(c.key));
    let data = [...rows];
    if (sortKey) {
      data.sort((a, b) => {
        const av = a[sortKey];
        const bv = b[sortKey];
        if (typeof av === 'number' && typeof bv === 'number') return sortDir === 'asc' ? av - bv : bv - av;
        return sortDir === 'asc' ? String(av ?? '').localeCompare(String(bv ?? '')) : String(bv ?? '').localeCompare(String(av ?? ''));
      });
    }

    const totalCount = total ?? rows.length;
    const bodyHtml =
      data.length === 0
        ? renderEmptyState({ illustration: 'search', title: emptyTitle, message: emptyMessage })
        : `
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  ${activeCols
                    .map(
                      (c) => `
                      <th class="${c.align === 'right' ? 'num' : ''}" style="cursor:pointer;" data-sort-key="${escapeHtml(c.key)}">
                        ${escapeHtml(c.label)}${sortKey === c.key ? (sortDir === 'asc' ? ' &#9650;' : ' &#9660;') : ''}
                      </th>
                    `,
                    )
                    .join('')}
                </tr>
              </thead>
              <tbody>
                ${data
                  .map(
                    (row, idx) => `
                    <tr data-row-idx="${idx}" ${onRowClick ? 'style="cursor:pointer;"' : ''}>
                      ${activeCols
                        .map((c) => {
                          const content = typeof c.render === 'function' ? c.render(row) : escapeHtml(row[c.key]);
                          return `<td class="${c.align === 'right' ? 'num' : ''}">${content}</td>`;
                        })
                        .join('')}
                    </tr>
                  `,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;

    container.innerHTML = `
      <div class="flex justify-between items-center gap-2 mb-3" style="flex-wrap:wrap;">
        <div class="xs muted">${escapeHtml(String(totalCount))} total record${totalCount === 1 ? '' : 's'}</div>
        <div class="flex gap-2">
          <button type="button" class="btn btn-sm" data-dt-export>${iconSvg('download', 'icon icon-sm')}<span>Export CSV</span></button>
        </div>
      </div>
      ${bodyHtml}
      ${
        onPage && totalCount > limit
          ? `
        <div class="pagination">
          <span>Showing ${data.length > 0 ? offset + 1 : 0}-${offset + data.length} of ${totalCount}</span>
          <div class="flex gap-2">
            <button type="button" class="btn btn-sm" data-dt-prev ${offset === 0 ? 'disabled' : ''}>Previous</button>
            <button type="button" class="btn btn-sm" data-dt-next ${offset + limit >= totalCount ? 'disabled' : ''}>Next</button>
          </div>
        </div>
      `
          : ''
      }
    `;

    container.querySelectorAll('[data-sort-key]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort-key');
        if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        else { sortKey = key; sortDir = 'asc'; }
        render();
      });
    });

    container.querySelector('[data-dt-export]')?.addEventListener('click', () => {
      exportRowsToCsv(exportFilename, activeCols, data);
    });

    container.querySelector('[data-dt-prev]')?.addEventListener('click', () => {
      if (offset >= limit) onPage?.(offset - limit);
    });
    container.querySelector('[data-dt-next]')?.addEventListener('click', () => {
      if (offset + limit < totalCount) onPage?.(offset + limit);
    });

    if (typeof onRowClick === 'function') {
      container.querySelectorAll('[data-row-idx]').forEach((tr) => {
        tr.addEventListener('click', () => {
          const idx = Number(tr.getAttribute('data-row-idx'));
          if (data[idx]) onRowClick(data[idx]);
        });
      });
    }
  };

  render();
}

