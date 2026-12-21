// Hash router with back/forward support, unsaved form guard, mount/unmount lifecycle, and 404 screen.
import { getState, hasPermission, setState } from './store.js';
import { matchRoute } from './routes.js';
import { renderEmptyState } from '../ui/empty_state.js';
import { confirmDialog } from '../ui/confirm.js';
import { escapeHtml } from './utils.js';

let activeCleanup = null;
let lastHash = '#/home';
let containerEl = null;
let onRouteChange = null;
let started = false;

export function navigate(path) {
  const clean = path.startsWith('#') ? path : `#${path.startsWith('/') ? path : `/${path}`}`;
  if (window.location.hash === clean) {
    void handleHashChange();
    return;
  }
  window.location.hash = clean;
}

export function startRouter(contentContainer, hooks = {}) {
  containerEl = contentContainer;
  onRouteChange = hooks.onRouteChange || null;
  if (!started) {
    started = true;
    window.addEventListener('hashchange', handleHashChange);
  }
  if (!window.location.hash) {
    window.location.hash = '#/home';
  } else {
    void handleHashChange();
  }
}

export function stopRouter() {
  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch {
      // Ignore unmount errors during route teardown.
    }
    activeCleanup = null;
  }
  if (started) {
    window.removeEventListener('hashchange', handleHashChange);
    started = false;
  }
}

async function handleHashChange() {
  if (!containerEl) return;
  const nextHash = window.location.hash || '#/home';

  if (getState().dirtyForm && nextHash !== lastHash) {
    const leave = await confirmDialog({
      title: 'Discard unsaved changes?',
      message: 'You have unsaved changes on this screen. Leave without saving?',
      confirmLabel: 'Discard changes',
      danger: true,
    });
    if (!leave) {
      window.location.hash = lastHash;
      return;
    }
    setState({ dirtyForm: false });
  }

  lastHash = nextHash;
  const match = matchRoute(nextHash);

  if (typeof activeCleanup === 'function') {
    try {
      activeCleanup();
    } catch {
      // Ignore unmount errors.
    }
    activeCleanup = null;
  }

  if (!match) {
    onRouteChange?.({ title: 'Not Found', path: nextHash.replace(/^#/, '') });
    containerEl.innerHTML = renderEmptyState({
      illustration: 'search',
      title: 'Screen not found',
      message: `No route matches "${nextHash.replace(/^#/, '')}". Return to the workspace overview.`,
      actionLabel: 'Back to Home',
      actionHref: '#/home',
    });
    return;
  }

  if (!hasPermission(match.route.permission)) {
    onRouteChange?.({ title: 'Access restricted', path: match.path });
    containerEl.innerHTML = renderEmptyState({
      illustration: 'shield',
      title: 'Access restricted',
      message: `Your role (${getState().user?.role || 'USER'}) does not have permission to open ${match.route.title}.`,
      actionLabel: 'Go to Home',
      actionHref: '#/home',
    });
    return;
  }

  onRouteChange?.({ title: match.route.title, path: match.path });
  containerEl.innerHTML = `
    <div class="flex-col gap-4">
      <div class="skeleton skeleton-title"></div>
      <div class="grid-stats">
        <div class="skeleton skeleton-card"></div>
        <div class="skeleton skeleton-card"></div>
        <div class="skeleton skeleton-card"></div>
        <div class="skeleton skeleton-card"></div>
      </div>
      <div class="skeleton skeleton-card" style="height:220px;"></div>
    </div>
  `;

  try {
    const mod = await match.route.loader();
    const mountFn = mod.mount || mod.default;
    if (typeof mountFn !== 'function') {
      throw new Error(`View module for ${match.route.path} does not export mount().`);
    }
    const wrapper = document.createElement('div');
    wrapper.className = 'anim-route';
    containerEl.innerHTML = '';
    containerEl.appendChild(wrapper);
    const cleanup = await mountFn(wrapper, { params: match.params, query: match.query, navigate });
    if (typeof cleanup === 'function') {
      activeCleanup = cleanup;
    }
  } catch (err) {
    containerEl.innerHTML = `
      <div class="alert alert-danger">
        <div><strong>Could not load ${escapeHtml(match.route.title)}</strong><div class="small mt-2">${escapeHtml(err?.message || 'Unexpected error')}</div></div>
      </div>
    `;
  }
}

