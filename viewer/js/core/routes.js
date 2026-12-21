// Single route table powering both the sidebar navigation and the hash router.
// Later phases append Scan Intake, Findings, Graph, Code Viewer, Git Insights, Compare and Reports here.

export const ROUTES = [
  {
    path: '/home',
    title: 'Home',
    group: 'Workspace',
    icon: 'home',
    permission: 'home',
    showInSidebar: true,
    loader: () => import('../views/home.js'),
  },
  {
    path: '/projects',
    title: 'Projects',
    group: 'Workspace',
    icon: 'folder',
    permission: 'projects',
    showInSidebar: true,
    loader: () => import('../views/projects.js'),
  },
  {
    path: '/jobs/:id',
    title: 'Scan Progress',
    group: 'Workspace',
    icon: 'gauge',
    permission: 'jobs',
    showInSidebar: false,
    loader: () => import('../views/scan_progress.js'),
  },
  {
    path: '/settings',
    title: 'Settings',
    group: 'Administration',
    icon: 'settings',
    permission: 'home',
    showInSidebar: true,
    loader: () => import('../views/settings.js'),
  },
  {
    path: '/help',
    title: 'Help',
    group: 'Administration',
    icon: 'help',
    permission: 'help',
    showInSidebar: true,
    loader: () => import('../views/help.js'),
  },
];

export function matchRoute(hashPath) {
  const clean = (hashPath || '/home').replace(/^#/, '') || '/home';
  const [pathname, queryStr = ''] = clean.split('?');
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const query = new URLSearchParams(queryStr);

  for (const route of ROUTES) {
    if (route.path === normalized) {
      return { route, params: {}, query, path: normalized };
    }
    const routeParts = route.path.split('/').filter(Boolean);
    const actualParts = normalized.split('/').filter(Boolean);
    if (routeParts.length !== actualParts.length) continue;

    const params = {};
    let matched = true;
    for (let i = 0; i < routeParts.length; i += 1) {
      if (routeParts[i].startsWith(':')) {
        params[routeParts[i].slice(1)] = decodeURIComponent(actualParts[i]);
      } else if (routeParts[i] !== actualParts[i]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return { route, params, query, path: normalized };
    }
  }
  return null;
}

export function sidebarGroups() {
  const groups = new Map();
  for (const route of ROUTES) {
    if (!route.showInSidebar) continue;
    const key = route.group || 'Workspace';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(route);
  }
  return [...groups.entries()].map(([name, items]) => ({ name, items }));
}

