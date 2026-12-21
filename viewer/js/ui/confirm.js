// Promise-based confirmation modal.
import { escapeHtml } from '../core/utils.js';
import { openModal } from './modal.js';

export function confirmDialog({
  title = 'Confirm action',
  message = 'Are you sure you want to continue?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const modal = openModal({
      title,
      contentHtml: `<p class="small muted">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="btn" data-confirm-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
      `,
      onMount: (el, close) => {
        el.querySelector('[data-confirm-cancel]')?.addEventListener('click', () => {
          finish(false);
          close();
        });
        el.querySelector('[data-confirm-ok]')?.addEventListener('click', () => {
          finish(true);
          close();
        });
      },
      onClose: () => finish(false),
    });

    if (!modal) finish(false);
  });
}

