// Accessible tab bar helper using data-action delegation.
import { escapeHtml, iconSvg } from '../core/utils.js';

export function renderTabs(tabs, activeId) {
  return `
    <div class="tabs" role="tablist">
      ${tabs
        .map(
          (tab) => `
          <button
            type="button"
            role="tab"
            class="tab-btn ${tab.id === activeId ? 'is-active' : ''}"
            aria-selected="${tab.id === activeId ? 'true' : 'false'}"
            data-tab-id="${escapeHtml(tab.id)}"
          >
            ${tab.icon ? iconSvg(tab.icon, 'icon icon-sm') : ''}
            <span>${escapeHtml(tab.label)}</span>
          </button>
        `,
        )
        .join('')}
    </div>
  `;
}

export function bindTabs(container, onChange) {
  const handler = (ev) => {
    const btn = ev.target.closest('[data-tab-id]');
    if (!btn || !container.contains(btn)) return;
    const id = btn.getAttribute('data-tab-id');
    onChange?.(id);
  };
  container.addEventListener('click', handler);
  return () => container.removeEventListener('click', handler);
}

