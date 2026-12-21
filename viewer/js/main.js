// Application entry point: drives the real-step boot splash (0 -> 100%),
// loads the inline SVG sprite, routes setup / login / authenticated app shell.
import { api, configureApiHandlers } from './core/api.js';
import { mountAppShell } from './core/shell.js';
import { loadLocalPreferences, setState } from './core/store.js';
import { prefersReducedMotion } from './core/utils.js';
import { toast } from './ui/toast.js';
import { mountLoginView } from './views/login.js';
import { mountSetupView } from './views/setup.js';

const rootEl = document.getElementById('app');
const splashEl = document.getElementById('boot-splash');
const splashFill = document.getElementById('boot-bar-fill');
const splashPct = document.getElementById('boot-pct');
const splashMsg = document.getElementById('boot-status');

let unmountShell = null;

function setBootProgress(pct, statusText) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (splashFill) splashFill.style.width = `${clamped}%`;
  if (splashPct) splashPct.textContent = `${clamped}%`;
  if (splashMsg && statusText) splashMsg.textContent = statusText;
}

function hideBootSplash() {
  if (!splashEl) return;
  const delay = prefersReducedMotion() ? 0 : 180;
  setTimeout(() => {
    splashEl.classList.add('is-done');
    setTimeout(() => splashEl.remove(), prefersReducedMotion() ? 0 : 420);
  }, delay);
}

async function loadSvgSprite() {
  try {
    const res = await fetch('/icons.svg', { cache: 'force-cache' });
    if (!res.ok) return;
    const text = await res.text();
    const wrap = document.createElement('div');
    wrap.style.display = 'none';
    wrap.innerHTML = text;
    document.body.prepend(wrap);
  } catch {
    // Non-fatal fallback.
  }
}

function showAuthenticatedApp() {
  if (typeof unmountShell === 'function') {
    unmountShell();
    unmountShell = null;
  }
  unmountShell = mountAppShell(rootEl, {
    onLogout: () => {
      if (typeof unmountShell === 'function') {
        unmountShell();
        unmountShell = null;
      }
      setState({ user: null, permissions: [] });
      mountLoginView(rootEl, {
        workspaceName: 'CodeGraph',
        onSuccess: async (res) => {
          setState({ user: res.user });
          await hydrateSessionAndMount();
        },
      });
    },
  });
}

async function hydrateSessionAndMount() {
  const me = await api.get('/api/auth/me', { skipAuthRedirect: true });
  setState({ user: me.user, permissions: me.permissions || [] });
  try {
    const settings = await api.get('/api/settings');
    setState({ workspace: settings.workspace || {}, ignoreRules: settings.ignoreRules || [] });
  } catch {
    // Keep defaults if settings fail.
  }
  showAuthenticatedApp();
}

async function boot() {
  setBootProgress(10, 'Loading icons...');
  await loadSvgSprite();

  setBootProgress(28, 'Checking workspace...');
  let setupStatus = { needsSetup: false, workspaceName: 'CodeGraph' };
  try {
    setupStatus = await api.get('/api/setup/status', { skipAuthRedirect: true });
    setState({
      setupLocked: !setupStatus.needsSetup,
      workspace: {
        workspaceName: setupStatus.workspaceName || 'CodeGraph',
        defaultTheme: setupStatus.defaultTheme || 'light',
        defaultDensity: setupStatus.defaultDensity || 'comfortable',
      },
    });
  } catch {
    // Continue to login check.
  }
  loadLocalPreferences();

  configureApiHandlers({
    onUnauthorized: () => {
      if (typeof unmountShell === 'function') {
        unmountShell();
        unmountShell = null;
      }
      setState({ user: null, permissions: [] });
      mountLoginView(rootEl, {
        workspaceName: setupStatus.workspaceName || 'CodeGraph',
        onSuccess: async () => {
          await hydrateSessionAndMount();
        },
      });
    },
    onForbidden: (err) => {
      toast({ type: 'warning', title: 'Access restricted', message: err.message });
    },
  });

  if (setupStatus.needsSetup) {
    setBootProgress(100, 'Ready for initial setup');
    mountSetupView(rootEl, {
      onComplete: async (res) => {
        setState({
          setupLocked: true,
          user: res.user,
          workspace: res.workspace || { workspaceName: 'CodeGraph' },
        });
        await hydrateSessionAndMount();
      },
    });
    hideBootSplash();
    return;
  }

  setBootProgress(58, 'Checking your session...');
  try {
    const me = await api.get('/api/auth/me', { skipAuthRedirect: true });
    setState({ user: me.user, permissions: me.permissions || [] });
    setBootProgress(82, 'Loading workspace settings...');
    try {
      const settings = await api.get('/api/settings');
      setState({ workspace: settings.workspace || {}, ignoreRules: settings.ignoreRules || [] });
    } catch {
      // Ignore optional settings error.
    }
    setBootProgress(94, 'Preparing your dashboard...');
    showAuthenticatedApp();
    setBootProgress(100, 'Ready');
  } catch {
    setBootProgress(100, 'Please sign in');
    mountLoginView(rootEl, {
      workspaceName: setupStatus.workspaceName || 'CodeGraph',
      onSuccess: async () => {
        await hydrateSessionAndMount();
      },
    });
  }

  hideBootSplash();
}

void boot();

