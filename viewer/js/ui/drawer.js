// Slide-over drawer panel with Escape dismissal.
import { escapeHtml, iconSvg } from '../core/utils.js';

export function openDrawer({ title = '', contentHtml = '', onMount, onClose } = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  backdrop.innerHTML = `
    <div class="drawer-panel">
      <div class="drawer-header">
        <h3>${escapeHtml(title)}</h3>
        <button type="button" class="btn btn-ghost btn-icon" data-drawer-close aria-label="Close drawer">
          ${iconSvg('x', 'icon icon-sm')}
        </button>
      </div>
      <div class="drawer-body">${contentHtml}</div>
    </div>
  `;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    onClose?.();
  };

  const onKey = (ev) => {
    if (ev.key === 'Escape') close();
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop || ev.target.closest('[data-drawer-close]')) {
      close();
    }
  });

  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  onMount?.(backdrop, close);
  return { el: backdrop, close };
}

