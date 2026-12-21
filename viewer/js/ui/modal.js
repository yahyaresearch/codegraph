// Accessible modal dialog helper with Escape close and backdrop dismissal.
import { escapeHtml, iconSvg } from '../core/utils.js';

export function openModal({ title = '', contentHtml = '', footerHtml = '', maxWidth = '520px', onMount, onClose } = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  backdrop.innerHTML = `
    <div class="modal-panel" style="max-width:${escapeHtml(maxWidth)};">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button type="button" class="btn btn-ghost btn-icon" data-modal-close aria-label="Close dialog">
          ${iconSvg('x', 'icon icon-sm')}
        </button>
      </div>
      <div class="modal-body">${contentHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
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
    if (ev.target === backdrop || ev.target.closest('[data-modal-close]')) {
      close();
    }
  });

  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);

  const firstInput = backdrop.querySelector('input, select, textarea, button.btn-primary');
  firstInput?.focus();
  onMount?.(backdrop, close);

  return { el: backdrop, close };
}

