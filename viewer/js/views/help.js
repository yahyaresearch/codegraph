// Help & keyboard shortcuts view.
import { escapeHtml, iconSvg } from '../core/utils.js';

const GUIDES = [
  {
    icon: 'play',
    title: 'Scanning Local Projects',
    body: 'Click "Start a scan" on the Home screen and paste any folder path on your computer. CodeGraph skips node_modules, .git, and build folders automatically and streams real progress via Server-Sent Events.',
  },
  {
    icon: 'shield',
    title: 'Roles & Security',
    body: 'The first account created during setup is the OWNER. Owners and Admins can create team users, assign roles (ADMIN, ANALYST, VIEWER), issue one-time password reset codes, and review the append-only audit log.',
  },
  {
    icon: 'database',
    title: 'Encrypted Backups',
    body: 'Owners can download hot SQLite backups under Settings -> Backup & Restore, optionally encrypted with AES-256-GCM using a passphrase. Restores verify integrity and automatically save a safety backup first.',
  },
  {
    icon: 'lock',
    title: '100% Local & Offline',
    body: 'CodeGraph stores everything inside a local SQLite database with zero external API keys, tokens, or third-party cloud requirements.',
  },
];

const SHORTCUTS = [
  { keys: '?', label: 'Open Help & Keyboard Shortcuts' },
  { keys: 'Esc', label: 'Close active modal or drawer' },
  { keys: 'Enter', label: 'Submit search or active form' },
  { keys: 'Tab', label: 'Move keyboard focus forward' },
];

export async function mount(container) {
  container.innerHTML = `
    <div class="flex-col gap-4">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Help &amp; Quick Guide</h2>
            <p class="card-subtitle">Everything you need to operate CodeGraph locally.</p>
          </div>
        </div>
        <div class="grid-2">
          ${GUIDES.map(
            (g) => `
            <div class="card" style="box-shadow:none;background:var(--surface-alt);">
              <div class="flex items-center gap-2 mb-3">
                <span class="stat-icon-tile" style="width:32px;height:32px;border-radius:9px;">${iconSvg(g.icon, 'icon icon-sm')}</span>
                <strong class="small">${escapeHtml(g.title)}</strong>
              </div>
              <p class="small muted">${escapeHtml(g.body)}</p>
            </div>
          `,
          ).join('')}
        </div>
      </div>

      <div class="card" style="max-width:540px;">
        <h3 class="card-title mb-3">Keyboard Shortcuts</h3>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Shortcut</th><th>Action</th></tr></thead>
            <tbody>
              ${SHORTCUTS.map((s) => `<tr><td style="width:120px;"><kbd>${escapeHtml(s.keys)}</kbd></td><td>${escapeHtml(s.label)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

