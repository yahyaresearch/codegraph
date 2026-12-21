// Lightweight reactive state container for the CodeGraph frontend.

const state = {
  setupLocked: true,
  user: null,
  permissions: [],
  workspace: {
    workspaceName: 'CodeGraph',
    logoDataUrl: '',
    defaultTheme: 'light',
    defaultDensity: 'comfortable',
  },
  ignoreRules: [],
  theme: 'light',
  density: 'comfortable',
  sidebarCollapsed: false,
  activeJob: null,
  notifications: [],
  unreadCount: 0,
  dirtyForm: false,
};

const listeners = new Set();

export function getState() {
  return state;
}

export function setState(patch) {
  Object.assign(state, patch);
  for (const fn of listeners) {
    try {
      fn(state);
    } catch {
      // Never break sibling subscribers.
    }
  }
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hasPermission(group) {
  if (!group) return true;
  if (!state.user) return false;
  if (state.user.role === 'OWNER') return true;
  return Array.isArray(state.permissions) && state.permissions.includes(group);
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('cg_theme', next);
  } catch {
    // Storage may be disabled in private contexts.
  }
  setState({ theme: next });
}

export function applyDensity(density) {
  const next = density === 'compact' ? 'compact' : 'comfortable';
  document.documentElement.setAttribute('data-density', next);
  try {
    localStorage.setItem('cg_density', next);
  } catch {
    // Ignore storage errors.
  }
  setState({ density: next });
}

export function loadLocalPreferences() {
  let theme = state.workspace.defaultTheme || 'light';
  let density = state.workspace.defaultDensity || 'comfortable';
  let collapsed = false;
  try {
    theme = localStorage.getItem('cg_theme') || theme;
    density = localStorage.getItem('cg_density') || density;
    collapsed = localStorage.getItem('cg_sidebar_collapsed') === '1';
  } catch {
    // Ignore storage errors.
  }
  applyTheme(theme);
  applyDensity(density);
  setState({ sidebarCollapsed: collapsed });
}

