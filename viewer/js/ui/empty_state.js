// Empty state component with 8 inline purple/lavender SVG illustrations.
import { escapeHtml } from '../core/utils.js';

const ILLUSTRATIONS = {
  folder: `<svg viewBox="0 0 120 96" fill="none"><rect x="14" y="24" width="92" height="58" rx="10" fill="#ede9fe" stroke="#a78bfa" stroke-width="2"/><path d="M14 30a8 8 0 0 1 8-8h26l8 8h42a8 8 0 0 1 8 8v6H14V30z" fill="#ddd6fe"/><circle cx="60" cy="58" r="10" fill="#7c3aed" opacity="0.2"/><path d="M55 58h10M60 53v10" stroke="#5b21b6" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  search: `<svg viewBox="0 0 120 96" fill="none"><circle cx="52" cy="44" r="24" fill="#ede9fe" stroke="#7c3aed" stroke-width="2.5"/><line x1="70" y1="62" x2="92" y2="82" stroke="#5b21b6" stroke-width="4" stroke-linecap="round"/><circle cx="46" cy="38" r="6" fill="#ffffff" opacity="0.7"/></svg>`,
  shield: `<svg viewBox="0 0 120 96" fill="none"><path d="M60 12 24 26v24c0 22 15 36 36 42 21-6 36-20 36-42V26L60 12z" fill="#ede9fe" stroke="#7c3aed" stroke-width="2.2"/><path d="M48 48h24v18H48z" rx="4" fill="#5b21b6"/><path d="M53 48v-5a7 7 0 0 1 14 0v5" stroke="#5b21b6" stroke-width="2.5"/></svg>`,
  graph: `<svg viewBox="0 0 120 96" fill="none"><line x1="32" y1="30" x2="88" y2="26" stroke="#c4b5fd" stroke-width="2.5"/><line x1="32" y1="30" x2="58" y2="70" stroke="#a78bfa" stroke-width="2.5"/><line x1="88" y1="26" x2="58" y2="70" stroke="#7c3aed" stroke-width="2.5"/><circle cx="32" cy="30" r="10" fill="#7c3aed"/><circle cx="88" cy="26" r="10" fill="#a78bfa"/><circle cx="58" cy="70" r="12" fill="#4c1d95"/></svg>`,
  check: `<svg viewBox="0 0 120 96" fill="none"><circle cx="60" cy="48" r="30" fill="#ecfdf3" stroke="#15803d" stroke-width="2.2"/><polyline points="46 49 56 59 75 39" stroke="#15803d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  database: `<svg viewBox="0 0 120 96" fill="none"><ellipse cx="60" cy="28" rx="30" ry="10" fill="#ddd6fe" stroke="#7c3aed" stroke-width="2"/><path d="M30 28v40c0 5.5 13.4 10 30 10s30-4.5 30-10V28" fill="#ede9fe" stroke="#7c3aed" stroke-width="2"/><path d="M30 48c0 5.5 13.4 10 30 10s30-4.5 30-10" stroke="#8b5cf6" stroke-width="2"/></svg>`,
  users: `<svg viewBox="0 0 120 96" fill="none"><circle cx="48" cy="36" r="12" fill="#a78bfa"/><path d="M24 76c0-13 10.7-22 24-22s24 9 24 22" fill="#ede9fe" stroke="#7c3aed" stroke-width="2"/><circle cx="78" cy="40" r="9" fill="#c4b5fd"/><path d="M68 74c2-10 9-16 18-16 8 0 15 6 16 16" fill="#f6f3ff" stroke="#a78bfa" stroke-width="2"/></svg>`,
  clock: `<svg viewBox="0 0 120 96" fill="none"><circle cx="60" cy="48" r="30" fill="#ede9fe" stroke="#7c3aed" stroke-width="2.2"/><line x1="60" y1="48" x2="60" y2="30" stroke="#4c1d95" stroke-width="3" stroke-linecap="round"/><line x1="60" y1="48" x2="74" y2="54" stroke="#7c3aed" stroke-width="3" stroke-linecap="round"/></svg>`,
};

export function renderEmptyState({
  illustration = 'folder',
  title = 'Nothing here yet',
  message = '',
  actionLabel = '',
  actionId = '',
  actionHref = '',
} = {}) {
  const svg = ILLUSTRATIONS[illustration] || ILLUSTRATIONS.folder;
  let actionHtml = '';
  if (actionLabel && actionHref) {
    actionHtml = `<a class="btn btn-primary mt-2" href="${escapeHtml(actionHref)}">${escapeHtml(actionLabel)}</a>`;
  } else if (actionLabel && actionId) {
    actionHtml = `<button type="button" class="btn btn-primary mt-2" data-action="${escapeHtml(actionId)}">${escapeHtml(actionLabel)}</button>`;
  }

  return `
    <div class="empty-state">
      ${svg}
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(message)}</p>
      ${actionHtml}
    </div>
  `;
}

