// Deterministic initials avatar using purple/lavender shades (no external images).
import { escapeHtml } from '../core/utils.js';

const PALETTE = ['#4c1d95', '#5b21b6', '#6d28d9', '#7c3aed', '#8b5cf6', '#6366f1', '#4f46e5', '#9333ea'];

export function renderAvatar(name = '?', { size = 32 } = {}) {
  const clean = String(name || '?').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const initials = parts.length >= 2
    ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
    : clean.slice(0, 2).toUpperCase() || '?';

  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = ((hash << 5) - hash) + clean.charCodeAt(i);
    hash |= 0;
  }
  const bg = PALETTE[Math.abs(hash) % PALETTE.length];

  return `<span style="display:inline-flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;border-radius:999px;background:${bg};color:#fff;font-weight:700;font-size:${Math.round(size * 0.38)}px;flex:0 0 ${size}px;" aria-hidden="true">${escapeHtml(initials)}</span>`;
}

