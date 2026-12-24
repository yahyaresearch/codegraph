// Reusable filter bar supporting selects, search input, and clear button.
import { escapeHtml, iconSvg } from '../core/utils.js';

export function mountFilterBar(container, { fields = [], values = {}, onChange } = {}) {
  const render = () => {
    const html = fields
      .map((f) => {
        const val = values[f.key] ?? '';
        if (f.type === 'select') {
          return `
            <select class="select" data-fb-key="${escapeHtml(f.key)}" style="width:auto;min-width:140px;">
              <option value="">${escapeHtml(f.placeholder || `All ${f.label}`)}</option>
              ${(f.options || [])
                .map((opt) => {
                  const oVal = typeof opt === 'string' ? opt : opt.value;
                  const oLabel = typeof opt === 'string' ? opt : opt.label;
                  return `<option value="${escapeHtml(oVal)}" ${val === oVal ? 'selected' : ''}>${escapeHtml(oLabel)}</option>`;
                })
                .join('')}
            </select>
          `;
        }
        return `<input class="input" type="search" data-fb-key="${escapeHtml(f.key)}" value="${escapeHtml(val)}" placeholder="${escapeHtml(f.placeholder || f.label)}" style="width:210px;" />`;
      })
      .join('');

    container.innerHTML = `
      <div class="flex gap-2 items-center" style="flex-wrap:wrap;margin-bottom:14px;">
        ${html}
        <button type="button" class="btn btn-ghost btn-sm" data-fb-clear>${iconSvg('x', 'icon icon-sm')}<span>Clear</span></button>
      </div>
    `;

    container.querySelectorAll('[data-fb-key]').forEach((el) => {
      const evName = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evName, () => {
        values[el.getAttribute('data-fb-key')] = el.value;
        onChange?.({ ...values });
      });
    });

    container.querySelector('[data-fb-clear]')?.addEventListener('click', () => {
      for (const f of fields) values[f.key] = '';
      render();
      onChange?.({ ...values });
    });
  };

  render();
}

