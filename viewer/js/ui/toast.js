// Toast notification manager.
import { escapeHtml, iconSvg } from '../core/utils.js';

function ensureHost() {
  let host = document.getElementById('cg-toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'cg-toast-host';
    host.className = 'toast-host';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  return host;
}

const TYPE_ICON = {
  info: 'info',
  success: 'check-circle',
  warning: 'alert',
  danger: 'x-circle',
};

export function toast({ type = 'info', title = '', message = '', durationMs = 4200 } = {}) {
  const host = ensureHost();
  const el = document.createElement('div');
  const safeType = TYPE_ICON[type] ? type : 'info';
  el.className = `toast toast-${safeType}`;
  el.innerHTML = `
    <span style="margin-top:2px;color:var(--${safeType === 'info' ? 'purple-600' : safeType});">${iconSvg(TYPE_ICON[safeType], 'icon icon-sm')}</span>
    <div style="flex:1;min-width:0;">
      ${title ? `<div style="font-weight:700;">${escapeHtml(title)}</div>` : ''}
      <div class="small muted">${escapeHtml(message)}</div>
    </div>
    <button type="button" class="btn btn-ghost btn-icon" style="width:24px;height:24px;" aria-label="Dismiss">${iconSvg('x', 'icon icon-sm')}</button>
  `;

  const remove = () => {
    if (el.parentNode) el.parentNode.removeChild(el);
  };

  el.querySelector('button')?.addEventListener('click', remove);
  host.appendChild(el);

  if (durationMs > 0) {
    setTimeout(remove, durationMs);
  }
  return remove;
}

