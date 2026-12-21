// Persistent SaaS application shell: purple sidebar, translucent topbar, notifications, theme toggle, job pill.
import { api } from './api.js';
import { sidebarGroups } from './routes.js';
import { navigate, startRouter, stopRouter } from './router.js';
import { applyTheme, getState, hasPermission, setState, subscribe } from './store.js';
import { escapeHtml, iconSvg, relativeTime, userInitials } from './utils.js';
import { toggleDropdown } from '../ui/dropdown.js';
import { openDrawer } from '../ui/drawer.js';
import { toast } from '../ui/toast.js';

export function mountAppShell(rootEl, { onLogout } = {}) {
  const groups = sidebarGroups();
  const st = getState();

  const brandLogo = st.workspace.logoDataUrl
    ? `<img class="brand-logo-img" src="${escapeHtml(st.workspace.logoDataUrl)}" alt="Logo" />`
    : iconSvg('logo', 'icon icon-lg');

  const navHtml = groups
    .map((group) => {
      const visibleItems = group.items.filter((item) => hasPermission(item.permission));
      if (visibleItems.length === 0) return '';
      const links = visibleItems
        .map(
          (item) => `
          <a href="#${escapeHtml(item.path)}" class="nav-item" data-nav-path="${escapeHtml(item.path)}" title="${escapeHtml(item.title)}">
            ${iconSvg(item.icon, 'icon')}
            <span class="nav-label">${escapeHtml(item.title)}</span>
          </a>
        `,
        )
        .join('');
      return `<div class="nav-group-label">${escapeHtml(group.name)}</div>${links}`;
    })
    .join('');

  rootEl.innerHTML = `
    <div class="app-shell">
      <div class="sidebar-scrim" id="cg-sidebar-scrim"></div>
      <aside class="sidebar ${st.sidebarCollapsed ? 'is-collapsed' : ''}" id="cg-sidebar" aria-label="Primary navigation">
        <div class="sidebar-brand">
          <a href="#/home" class="brand-link">
            <span class="brand-mark-box">${brandLogo}</span>
            <span class="brand-text truncate" id="cg-brand-name">${escapeHtml(st.workspace.workspaceName || 'CodeGraph')}</span>
          </a>
          <button type="button" class="collapse-btn" id="cg-collapse-btn" title="Collapse sidebar" aria-label="Collapse sidebar">
            ${iconSvg('chevron-right', 'icon icon-sm')}
          </button>
        </div>
        <nav class="sidebar-nav">${navHtml}</nav>
        <div class="sidebar-footer">
          <div class="user-card">
            <div class="user-avatar" id="cg-user-avatar">${escapeHtml(userInitials(st.user?.displayName, st.user?.email))}</div>
            <div class="user-card-meta truncate" style="min-width:0;flex:1;">
              <div class="user-card-name truncate" id="cg-user-name">${escapeHtml(st.user?.displayName || st.user?.email || 'User')}</div>
              <div class="user-card-role">${escapeHtml(st.user?.role || '')}</div>
            </div>
          </div>
        </div>
      </aside>

      <div class="app-main">
        <header class="topbar">
          <div class="topbar-left">
            <button type="button" class="mobile-menu-btn" id="cg-mobile-menu" aria-label="Open menu">
              ${iconSvg('menu', 'icon')}
            </button>
            <div class="breadcrumb" id="cg-breadcrumb">
              <span>${escapeHtml(st.workspace.workspaceName || 'CodeGraph')}</span>
              ${iconSvg('chevron-right', 'icon icon-sm')}
              <span class="breadcrumb-current" id="cg-page-title">Home</span>
            </div>
          </div>

          <div class="topbar-right">
            <div class="topbar-search" title="Search projects">
              ${iconSvg('search', 'icon icon-sm')}
              <input type="search" id="cg-global-search" placeholder="Search projects..." aria-label="Search projects" />
            </div>

            <a href="#/jobs/" class="topbar-job-pill hidden" id="cg-active-job-pill">
              <span class="live-dot"></span>
              <span id="cg-active-job-text">Scanning 0%</span>
              <span class="topbar-job-bar"><span id="cg-active-job-fill" style="width:0%"></span></span>
            </a>

            <button type="button" class="btn btn-ghost btn-icon" id="cg-theme-toggle" title="Toggle theme" aria-label="Toggle theme">
              ${iconSvg(st.theme === 'dark' ? 'sun' : 'moon', 'icon')}
            </button>

            <button type="button" class="btn btn-ghost btn-icon" id="cg-bell-btn" title="Notifications" aria-label="Notifications" style="position:relative;">
              ${iconSvg('bell', 'icon')}
              <span id="cg-bell-badge" class="hidden" style="position:absolute;top:5px;right:5px;width:8px;height:8px;border-radius:99px;background:#7c3aed;"></span>
            </button>

            <div class="dropdown">
              <button type="button" class="btn btn-sm" id="cg-user-menu-btn" aria-haspopup="true">
                ${iconSvg('user', 'icon icon-sm')}
                <span class="truncate" style="max-width:120px;">${escapeHtml(st.user?.displayName || 'Account')}</span>
                ${iconSvg('chevron-down', 'icon icon-sm')}
              </button>
              <div class="dropdown-menu hidden" id="cg-user-menu">
                <button type="button" class="dropdown-item" data-action="go-settings">${iconSvg('settings', 'icon icon-sm')}<span>Settings</span></button>
                <button type="button" class="dropdown-item" data-action="go-help">${iconSvg('help', 'icon icon-sm')}<span>Help &amp; Shortcuts</span></button>
                <div class="dropdown-divider"></div>
                <button type="button" class="dropdown-item" data-action="logout" style="color:var(--danger);">${iconSvg('logout', 'icon icon-sm')}<span>Sign Out</span></button>
              </div>
            </div>
          </div>
        </header>

        <main class="app-content" id="cg-route-outlet"></main>
      </div>
    </div>
  `;

  const sidebar = rootEl.querySelector('#cg-sidebar');
  const scrim = rootEl.querySelector('#cg-sidebar-scrim');
  const titleEl = rootEl.querySelector('#cg-page-title');
  const outlet = rootEl.querySelector('#cg-route-outlet');
  const userMenuBtn = rootEl.querySelector('#cg-user-menu-btn');
  const userMenu = rootEl.querySelector('#cg-user-menu');
  const themeBtn = rootEl.querySelector('#cg-theme-toggle');
  const searchInput = rootEl.querySelector('#cg-global-search');
  const jobPill = rootEl.querySelector('#cg-active-job-pill');
  const jobText = rootEl.querySelector('#cg-active-job-text');
  const jobFill = rootEl.querySelector('#cg-active-job-fill');

  const closeMobile = () => {
    sidebar?.classList.remove('is-open');
    scrim?.classList.remove('is-open');
  };

  rootEl.querySelector('#cg-mobile-menu')?.addEventListener('click', () => {
    sidebar?.classList.add('is-open');
    scrim?.classList.add('is-open');
  });
  scrim?.addEventListener('click', closeMobile);

  rootEl.querySelector('#cg-collapse-btn')?.addEventListener('click', () => {
    const next = !getState().sidebarCollapsed;
    sidebar?.classList.toggle('is-collapsed', next);
    setState({ sidebarCollapsed: next });
    try {
      localStorage.setItem('cg_sidebar_collapsed', next ? '1' : '0');
    } catch {
      // Ignore storage errors.
    }
  });

  themeBtn?.addEventListener('click', () => {
    const next = getState().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    themeBtn.innerHTML = iconSvg(next === 'dark' ? 'sun' : 'moon', 'icon');
  });

  userMenuBtn?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    toggleDropdown(userMenu);
  });

  userMenu?.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    userMenu.classList.add('hidden');
    const action = btn.getAttribute('data-action');
    if (action === 'go-settings') navigate('/settings');
    else if (action === 'go-help') navigate('/help');
    else if (action === 'logout') {
      try {
        await api.post('/api/auth/logout', {});
      } catch {
        // Proceed to login view even if session was already cleared.
      }
      onLogout?.();
    }
  });

  searchInput?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      const q = searchInput.value.trim();
      navigate(q ? `/projects?q=${encodeURIComponent(q)}` : '/projects');
    }
  });

  rootEl.querySelector('#cg-bell-btn')?.addEventListener('click', async () => {
    let items = [];
    try {
      const data = await api.get('/api/notifications?limit=30');
      items = data.items || [];
      setState({ notifications: items, unreadCount: data.unreadCount || 0 });
    } catch (err) {
      toast({ type: 'warning', message: err.message });
    }
    const bodyHtml =
      items.length === 0
        ? `<div class="muted small">You are all caught up. Scan updates and alerts appear here.</div>`
        : items
            .map(
              (n) => `
              <div class="card" style="padding:12px;margin-bottom:10px;">
                <div class="flex justify-between items-center gap-2">
                  <strong class="small">${escapeHtml(n.title)}</strong>
                  <span class="xs muted">${escapeHtml(relativeTime(n.createdAt))}</span>
                </div>
                <div class="small muted mt-2">${escapeHtml(n.body)}</div>
              </div>
            `,
            )
            .join('');
    openDrawer({ title: 'Notifications', contentHtml: bodyHtml });
  });

  const onDocClick = () => userMenu?.classList.add('hidden');
  document.addEventListener('click', onDocClick);

  const onKeyDown = (ev) => {
    if (ev.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) {
      navigate('/help');
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const unsub = subscribe((cur) => {
    const brandNameEl = rootEl.querySelector('#cg-brand-name');
    if (brandNameEl) brandNameEl.textContent = cur.workspace.workspaceName || 'CodeGraph';
    const userNameEl = rootEl.querySelector('#cg-user-name');
    if (userNameEl && cur.user) userNameEl.textContent = cur.user.displayName || cur.user.email;
    const bellBadge = rootEl.querySelector('#cg-bell-badge');
    bellBadge?.classList.toggle('hidden', !(cur.unreadCount > 0));

    if (cur.activeJob && (cur.activeJob.status === 'queued' || cur.activeJob.status === 'running')) {
      jobPill?.classList.remove('hidden');
      jobPill?.setAttribute('href', `#/jobs/${encodeURIComponent(cur.activeJob.id)}`);
      if (jobText) jobText.textContent = `${cur.activeJob.percent}%`;
      if (jobFill) jobFill.style.width = `${cur.activeJob.percent}%`;
    } else {
      jobPill?.classList.add('hidden');
    }
  });

  startRouter(outlet, {
    onRouteChange: ({ title, path }) => {
      if (titleEl) titleEl.textContent = title;
      rootEl.querySelectorAll('.nav-item').forEach((link) => {
        const match = link.getAttribute('data-nav-path') === path;
        link.classList.toggle('is-active', match);
      });
      closeMobile();
    },
  });

  return () => {
    stopRouter();
    unsub();
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKeyDown);
  };
}

