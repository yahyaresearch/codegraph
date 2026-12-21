// Multi-tab Settings screen: Profile, Workspace, Users & roles, Security, Backup & Restore, Activity log, Appearance.
import { api } from '../core/api.js';
import { applyDensity, applyTheme, getState, hasPermission, setState } from '../core/store.js';
import { escapeHtml, formatBytes, formatDateTime, iconSvg } from '../core/utils.js';
import { bindTabs, renderTabs } from '../ui/tabs.js';
import { toast } from '../ui/toast.js';
import { openModal } from '../ui/modal.js';
import { confirmDialog } from '../ui/confirm.js';

export async function mount(container, { query }) {
  const canSettings = hasPermission('settings');
  const canUsers = hasPermission('users');
  const canBackup = hasPermission('backup');
  const canAudit = hasPermission('audit');

  const tabs = [
    { id: 'profile', label: 'Profile', icon: 'user' },
    ...(canSettings ? [{ id: 'workspace', label: 'Workspace', icon: 'sliders' }] : []),
    ...(canUsers ? [{ id: 'users', label: 'Users & Roles', icon: 'users' }] : []),
    { id: 'security', label: 'Security', icon: 'lock' },
    ...(canBackup ? [{ id: 'backup', label: 'Backup & Restore', icon: 'database' }] : []),
    ...(canAudit ? [{ id: 'audit', label: 'Activity Log', icon: 'clock' }] : []),
    { id: 'appearance', label: 'Appearance', icon: 'sun' },
  ];

  let activeTab = query?.get('tab') || 'profile';
  if (!tabs.some((t) => t.id === activeTab)) activeTab = 'profile';

  let workspace = getState().workspace;
  let ignoreRules = [];
  let users = [];
  let sessions = [];
  let backupLogs = [];
  let dbSizeBytes = 0;
  let auditLogs = [];
  let auditTotal = 0;
  let auditSearch = '';
  let auditOffset = 0;
  const auditLimit = 25;

  const loadTabData = async () => {
    try {
      if (activeTab === 'workspace') {
        const d = await api.get('/api/settings');
        workspace = d.workspace || workspace;
        ignoreRules = d.ignoreRules || [];
        setState({ workspace, ignoreRules });
      } else if (activeTab === 'users' && canUsers) {
        const d = await api.get('/api/auth/users?limit=100');
        users = d.items || [];
      } else if (activeTab === 'security') {
        const d = await api.get('/api/auth/sessions');
        sessions = d.sessions || [];
      } else if (activeTab === 'backup' && canBackup) {
        const d = await api.get('/api/backup/logs?limit=50');
        backupLogs = d.items || [];
        dbSizeBytes = d.dbSizeBytes || 0;
      } else if (activeTab === 'audit' && canAudit) {
        const q = auditSearch ? `&search=${encodeURIComponent(auditSearch)}` : '';
        const d = await api.get(`/api/audit?limit=${auditLimit}&offset=${auditOffset}${q}`);
        auditLogs = d.items || [];
        auditTotal = d.total || 0;
      }
    } catch (err) {
      toast({ type: 'danger', message: err.message });
    }
  };

  const renderProfile = () => {
    const u = getState().user || {};
    return `
      <div class="card">
        <div class="card-header"><div><h3 class="card-title">Your Profile</h3><p class="card-subtitle">Signed-in account details.</p></div><span class="badge">${escapeHtml(u.role || '')}</span></div>
        <div class="grid-2">
          <div class="field"><span class="field-label">Display Name</span><div class="input" style="background:var(--surface-alt);">${escapeHtml(u.displayName || '')}</div></div>
          <div class="field"><span class="field-label">Email Address</span><div class="input" style="background:var(--surface-alt);">${escapeHtml(u.email || '')}</div></div>
          <div class="field"><span class="field-label">Last Sign In</span><div class="input" style="background:var(--surface-alt);">${escapeHtml(formatDateTime(u.lastLoginAt))}</div></div>
          <div class="field"><span class="field-label">Account Created</span><div class="input" style="background:var(--surface-alt);">${escapeHtml(formatDateTime(u.createdAt))}</div></div>
        </div>
      </div>
    `;
  };

  const renderWorkspace = () => `
    <div class="flex-col gap-4">
      <form class="card flex-col gap-4" id="ws-form">
        <div class="card-header" style="margin-bottom:0;">
          <div><h3 class="card-title">Workspace Settings</h3><p class="card-subtitle">Branding, scan thresholds, and session timeout.</p></div>
          <button type="submit" class="btn btn-primary btn-sm">Save Settings</button>
        </div>
        <div class="grid-2">
          <div class="field">
            <label class="field-label" for="ws-name">Workspace Name</label>
            <input class="input" id="ws-name" value="${escapeHtml(workspace.workspaceName || '')}" required />
          </div>
          <div class="field">
            <label class="field-label" for="ws-logo">Logo (PNG/JPG, max 300 KB)</label>
            <input class="input" id="ws-logo" type="file" accept="image/png,image/jpeg" />
          </div>
          <div class="field">
            <label class="field-label" for="ws-large">Large file threshold (lines)</label>
            <input class="input" id="ws-large" type="number" min="100" max="5000" value="${escapeHtml(String(workspace.largeFileLines ?? 500))}" />
          </div>
          <div class="field">
            <label class="field-label" for="ws-cc">Complexity limit</label>
            <input class="input" id="ws-cc" type="number" min="5" max="100" value="${escapeHtml(String(workspace.complexityLimit ?? 15))}" />
          </div>
          <div class="field">
            <label class="field-label" for="ws-dup">Duplicate block size (lines)</label>
            <input class="input" id="ws-dup" type="number" min="3" max="50" value="${escapeHtml(String(workspace.duplicateBlockSize ?? 6))}" />
          </div>
          <div class="field">
            <label class="field-label" for="ws-idle">Session idle timeout (minutes)</label>
            <input class="input" id="ws-idle" type="number" min="5" max="1440" value="${escapeHtml(String(workspace.sessionIdleMinutes ?? 60))}" />
          </div>
        </div>
      </form>

      <div class="card">
        <div class="card-header">
          <div><h3 class="card-title">Ignore Rules</h3><p class="card-subtitle">Folders and patterns skipped during local scans.</p></div>
        </div>
        <form class="flex gap-2 mb-4" id="ign-form">
          <input class="input" id="ign-pattern" placeholder="e.g. vendor or .cache" style="max-width:260px;" required />
          <input class="input" id="ign-reason" placeholder="Reason (optional)" style="max-width:260px;" />
          <button type="submit" class="btn btn-primary btn-sm">${iconSvg('plus', 'icon icon-sm')}<span>Add Rule</span></button>
        </form>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Pattern</th><th>Category</th><th>Reason</th><th class="num">Action</th></tr></thead>
            <tbody>
              ${ignoreRules
                .map(
                  (r) => `
                  <tr>
                    <td><code>${escapeHtml(r.pattern)}</code></td>
                    <td><span class="badge">${escapeHtml(r.category)}</span></td>
                    <td class="muted">${escapeHtml(r.reason || '-')}</td>
                    <td class="num"><button type="button" class="btn btn-danger btn-sm" data-action="del-ignore" data-id="${escapeHtml(r.id)}">Remove</button></td>
                  </tr>
                `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const renderUsers = () => `
    <div class="card">
      <div class="card-header">
        <div><h3 class="card-title">Users &amp; Roles</h3><p class="card-subtitle">Manage local team accounts and issue one-time reset codes.</p></div>
        <button type="button" class="btn btn-primary btn-sm" data-action="add-user">${iconSvg('plus', 'icon icon-sm')}<span>Add User</span></button>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Last Login</th><th class="num">Actions</th></tr></thead>
          <tbody>
            ${users
              .map(
                (u) => `
                <tr>
                  <td><strong>${escapeHtml(u.displayName)}</strong><div class="xs muted">${escapeHtml(u.email)}</div></td>
                  <td><span class="badge">${escapeHtml(u.role)}</span></td>
                  <td><span class="pill pill-${u.isActive ? 'success' : 'danger'}">${u.isActive ? 'Active' : 'Disabled'}</span></td>
                  <td class="muted xs">${escapeHtml(formatDateTime(u.lastLoginAt))}</td>
                  <td class="num">
                    <div class="flex gap-2" style="justify-content:flex-end;">
                      <button type="button" class="btn btn-sm" data-action="reset-code" data-id="${escapeHtml(u.id)}">${iconSvg('key', 'icon icon-sm')}<span>Reset Code</span></button>
                      ${u.role !== 'OWNER' ? `<button type="button" class="btn btn-sm ${u.isActive ? 'btn-danger' : ''}" data-action="toggle-user" data-id="${escapeHtml(u.id)}" data-active="${u.isActive ? '1' : '0'}">${u.isActive ? 'Disable' : 'Enable'}</button>` : ''}
                    </div>
                  </td>
                </tr>
              `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const renderSecurity = () => `
    <div class="flex-col gap-4">
      <form class="card flex-col gap-4" id="pw-form" style="max-width:520px;">
        <div><h3 class="card-title">Change Password</h3><p class="card-subtitle">Minimum 10 characters; cannot match your email.</p></div>
        <div class="field"><label class="field-label" for="pw-cur">Current Password</label><input class="input" id="pw-cur" type="password" required /></div>
        <div class="field"><label class="field-label" for="pw-new">New Password</label><input class="input" id="pw-new" type="password" required /></div>
        <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;">Update Password</button>
      </form>

      <div class="card">
        <div class="card-header">
          <div><h3 class="card-title">Active Sessions</h3><p class="card-subtitle">Revoke all sessions to sign out everywhere.</p></div>
          <button type="button" class="btn btn-danger btn-sm" data-action="logout-all">Log Out Everywhere</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Device / Agent</th><th>IP</th><th>Last Seen</th><th>State</th></tr></thead>
            <tbody>
              ${sessions
                .map(
                  (s) => `
                  <tr>
                    <td class="truncate" style="max-width:280px;">${escapeHtml(s.userAgent || 'Browser')}</td>
                    <td><code>${escapeHtml(s.ipAddress || '-')}</code></td>
                    <td class="xs muted">${escapeHtml(formatDateTime(s.lastSeenAt))}</td>
                    <td>${s.isCurrent ? '<span class="pill pill-success">Current</span>' : '<span class="pill">Active</span>'}</td>
                  </tr>
                `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const renderBackup = () => `
    <div class="flex-col gap-4">
      <div class="card">
        <div class="card-header">
          <div><h3 class="card-title">Backup &amp; Restore</h3><p class="card-subtitle">Current SQLite size: <strong>${escapeHtml(formatBytes(dbSizeBytes))}</strong>. OWNER only.</p></div>
        </div>
        <div class="flex gap-3" style="flex-wrap:wrap;align-items:flex-end;">
          <div class="field" style="min-width:240px;">
            <label class="field-label" for="bk-pass">Encryption passphrase (optional)</label>
            <input class="input" id="bk-pass" type="password" placeholder="Min 6 chars for AES-256-GCM" />
          </div>
          <button type="button" class="btn btn-primary" data-action="download-backup">${iconSvg('download', 'icon icon-sm')}<span>Download Backup</span></button>
        </div>
        <div class="dropdown-divider" style="margin:18px 0;"></div>
        <div class="flex gap-3" style="flex-wrap:wrap;align-items:flex-end;">
          <div class="field" style="min-width:240px;">
            <label class="field-label" for="bk-file">Restore from backup file</label>
            <input class="input" id="bk-file" type="file" accept=".sqlite,.cgbk" />
          </div>
          <button type="button" class="btn btn-danger" data-action="restore-backup">${iconSvg('upload', 'icon icon-sm')}<span>Verify &amp; Stage Restore</span></button>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title mb-3">Backup History</h3>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Action</th><th>File</th><th class="num">Size</th><th>Encrypted</th><th>Note</th><th>Date</th></tr></thead>
            <tbody>
              ${backupLogs.length === 0 ? '<tr><td colspan="6" class="muted">No backups recorded yet.</td></tr>' : backupLogs.map((b) => `<tr><td><span class="badge">${escapeHtml(b.action)}</span></td><td><code>${escapeHtml(b.filename)}</code></td><td class="num">${escapeHtml(formatBytes(b.fileSizeBytes))}</td><td>${b.encrypted ? 'Yes' : 'No'}</td><td class="xs muted">${escapeHtml(b.note)}</td><td class="xs muted">${escapeHtml(formatDateTime(b.createdAt))}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const renderAudit = () => `
    <div class="card">
      <div class="card-header">
        <div><h3 class="card-title">Activity Log</h3><p class="card-subtitle">Append-only audit trail (${escapeHtml(String(auditTotal))} events).</p></div>
        <form class="flex gap-2" id="aud-search-form">
          <input class="input" id="aud-search" value="${escapeHtml(auditSearch)}" placeholder="Search events..." style="width:220px;" />
          <button type="submit" class="btn btn-sm">Filter</button>
        </form>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Event</th><th>Summary</th><th>Actor</th><th>IP</th><th>Timestamp</th></tr></thead>
          <tbody>
            ${auditLogs.length === 0 ? '<tr><td colspan="5" class="muted">No matching events.</td></tr>' : auditLogs.map((a) => `<tr><td><span class="badge">${escapeHtml(a.eventType)}</span></td><td>${escapeHtml(a.summary)}</td><td class="xs muted">${escapeHtml(a.actorEmail || 'system')}</td><td><code class="xs">${escapeHtml(a.ipAddress || '-')}</code></td><td class="xs muted">${escapeHtml(formatDateTime(a.createdAt))}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <span>Showing ${auditLogs.length} of ${auditTotal}</span>
        <div class="flex gap-2">
          <button type="button" class="btn btn-sm" data-action="aud-prev" ${auditOffset === 0 ? 'disabled' : ''}>Previous</button>
          <button type="button" class="btn btn-sm" data-action="aud-next" ${auditOffset + auditLimit >= auditTotal ? 'disabled' : ''}>Next</button>
        </div>
      </div>
    </div>
  `;

  const renderAppearance = () => {
    const st = getState();
    return `
      <div class="card" style="max-width:560px;">
        <h3 class="card-title mb-3">Appearance</h3>
        <div class="flex-col gap-4">
          <div class="field">
            <label class="field-label" for="ap-theme">Color Theme</label>
            <select class="select" id="ap-theme">
              <option value="light" ${st.theme === 'light' ? 'selected' : ''}>Light (White + Soft Lavender)</option>
              <option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>Dark (Deep Purple Surfaces)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="ap-density">Table &amp; Card Density</label>
            <select class="select" id="ap-density">
              <option value="comfortable" ${st.density === 'comfortable' ? 'selected' : ''}>Comfortable</option>
              <option value="compact" ${st.density === 'compact' ? 'selected' : ''}>Compact</option>
            </select>
          </div>
        </div>
      </div>
    `;
  };

  const render = () => {
    let panel = '';
    if (activeTab === 'profile') panel = renderProfile();
    else if (activeTab === 'workspace') panel = renderWorkspace();
    else if (activeTab === 'users') panel = renderUsers();
    else if (activeTab === 'security') panel = renderSecurity();
    else if (activeTab === 'backup') panel = renderBackup();
    else if (activeTab === 'audit') panel = renderAudit();
    else if (activeTab === 'appearance') panel = renderAppearance();

    container.innerHTML = `${renderTabs(tabs, activeTab)}${panel}`;
    bindForms();
  };

  const bindForms = () => {
    container.querySelector('#ap-theme')?.addEventListener('change', (ev) => applyTheme(ev.target.value));
    container.querySelector('#ap-density')?.addEventListener('change', (ev) => applyDensity(ev.target.value));

    container.querySelector('#ws-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      let logoDataUrl = workspace.logoDataUrl || '';
      const file = container.querySelector('#ws-logo')?.files?.[0];
      if (file) {
        if (file.size > 300 * 1024) {
          toast({ type: 'danger', message: 'Logo must be 300 KB or smaller.' });
          return;
        }
        logoDataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        });
      }
      try {
        const res = await api.put('/api/settings', {
          workspaceName: container.querySelector('#ws-name')?.value.trim(),
          logoDataUrl,
          largeFileLines: Number(container.querySelector('#ws-large')?.value),
          complexityLimit: Number(container.querySelector('#ws-cc')?.value),
          duplicateBlockSize: Number(container.querySelector('#ws-dup')?.value),
          sessionIdleMinutes: Number(container.querySelector('#ws-idle')?.value),
        });
        workspace = res.workspace;
        setState({ workspace });
        toast({ type: 'success', message: 'Workspace settings saved.' });
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    });

    container.querySelector('#ign-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const pattern = container.querySelector('#ign-pattern')?.value.trim() || '';
      const reason = container.querySelector('#ign-reason')?.value.trim() || '';
      try {
        const res = await api.post('/api/settings/ignore-rules', { pattern, reason });
        ignoreRules = res.ignoreRules || [];
        render();
        toast({ type: 'success', message: `Added ignore rule "${pattern}".` });
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    });

    container.querySelector('#pw-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const currentPassword = container.querySelector('#pw-cur')?.value || '';
      const newPassword = container.querySelector('#pw-new')?.value || '';
      try {
        await api.post('/api/auth/change-password', { currentPassword, newPassword });
        toast({ type: 'success', message: 'Password updated successfully.' });
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    });

    container.querySelector('#aud-search-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      auditSearch = container.querySelector('#aud-search')?.value.trim() || '';
      auditOffset = 0;
      await loadTabData();
      render();
    });
  };

  const unbindTabs = bindTabs(container, async (nextTab) => {
    activeTab = nextTab;
    await loadTabData();
    render();
  });

  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const id = btn.getAttribute('data-id');

    if (action === 'del-ignore') {
      try {
        const res = await api.del(`/api/settings/ignore-rules/${encodeURIComponent(id)}`);
        ignoreRules = res.ignoreRules || [];
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    } else if (action === 'add-user') {
      openModal({
        title: 'Create Team User',
        contentHtml: `
          <div class="flex-col gap-3">
            <div class="field"><label class="field-label">Full Name</label><input class="input" id="nu-name" required /></div>
            <div class="field"><label class="field-label">Email</label><input class="input" id="nu-email" type="email" required /></div>
            <div class="field"><label class="field-label">Role</label><select class="select" id="nu-role"><option value="VIEWER">VIEWER</option><option value="ANALYST">ANALYST</option><option value="ADMIN">ADMIN</option></select></div>
            <div class="field"><label class="field-label">Temporary Password (min 10 chars)</label><input class="input" id="nu-pw" type="password" required /></div>
          </div>
        `,
        footerHtml: `<button type="button" class="btn" data-modal-close>Cancel</button><button type="button" class="btn btn-primary" id="nu-save">Create User</button>`,
        onMount: (el, close) => {
          el.querySelector('#nu-save')?.addEventListener('click', async () => {
            try {
              await api.post('/api/auth/users', {
                displayName: el.querySelector('#nu-name')?.value.trim(),
                email: el.querySelector('#nu-email')?.value.trim(),
                role: el.querySelector('#nu-role')?.value,
                password: el.querySelector('#nu-pw')?.value,
              });
              close();
              await loadTabData();
              render();
              toast({ type: 'success', message: 'User account created.' });
            } catch (err) {
              toast({ type: 'danger', message: err.message });
            }
          });
        },
      });
    } else if (action === 'reset-code') {
      try {
        const res = await api.post(`/api/auth/users/${encodeURIComponent(id)}/reset-code`, {});
        openModal({
          title: 'One-Time Reset Code',
          contentHtml: `<p class="small muted mb-3">Share this code securely with the user. It expires at ${escapeHtml(formatDateTime(res.expiresAt))}.</p><div class="input" style="text-align:center;font-family:var(--font-mono);font-size:1.25rem;letter-spacing:0.12em;">${escapeHtml(res.code)}</div>`,
          footerHtml: `<button type="button" class="btn btn-primary" data-modal-close>Done</button>`,
        });
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    } else if (action === 'toggle-user') {
      const nextActive = btn.getAttribute('data-active') !== '1';
      try {
        await api.patch(`/api/auth/users/${encodeURIComponent(id)}/status`, { isActive: nextActive });
        await loadTabData();
        render();
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    } else if (action === 'logout-all') {
      const ok = await confirmDialog({ title: 'Log out everywhere?', message: 'All active browser sessions for your account will be revoked immediately.', confirmLabel: 'Revoke all', danger: true });
      if (!ok) return;
      await api.post('/api/auth/logout-all', {});
      window.location.reload();
    } else if (action === 'download-backup') {
      const passphrase = container.querySelector('#bk-pass')?.value || '';
      try {
        const { blob, disposition } = await api.download('/api/backup/create', { passphrase });
        const match = /filename="([^"]+)"/.exec(disposition);
        const filename = match ? match[1] : 'codegraph-backup.sqlite';
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        await loadTabData();
        render();
        toast({ type: 'success', message: `Downloaded ${filename}` });
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    } else if (action === 'restore-backup') {
      const file = container.querySelector('#bk-file')?.files?.[0];
      if (!file) {
        toast({ type: 'warning', message: 'Choose a backup file first.' });
        return;
      }
      const passphrase = container.querySelector('#bk-pass')?.value || '';
      const ok = await confirmDialog({ title: 'Verify & stage restore?', message: 'CodeGraph will check integrity, save an automatic safety backup, and stage the database for the next restart.', confirmLabel: 'Verify & Stage', danger: true });
      if (!ok) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      try {
        const res = await api.post('/api/backup/restore', { fileBase64: btoa(bin), filename: file.name, passphrase });
        await loadTabData();
        render();
        toast({ type: 'success', title: 'Restore staged', message: `Safety backup: ${res.autoBackupFilename}` });
      } catch (err) {
        toast({ type: 'danger', message: err.message });
      }
    } else if (action === 'aud-prev' && auditOffset >= auditLimit) {
      auditOffset -= auditLimit;
      await loadTabData();
      render();
    } else if (action === 'aud-next' && auditOffset + auditLimit < auditTotal) {
      auditOffset += auditLimit;
      await loadTabData();
      render();
    }
  };

  container.addEventListener('click', onClick);
  await loadTabData();
  render();

  return () => {
    unbindTabs();
    container.removeEventListener('click', onClick);
  };
}

