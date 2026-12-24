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
    path: '/scan/new',
    title: 'New Scan',
    group: 'Scan',
    icon: 'play',
    permission: 'scans',
    showInSidebar: true,
    loader: () => import('../views/intake.js'),
  },
  {
    path: '/scans',
    title: 'Scans',
    group: 'Scan',
    icon: 'gauge',
    permission: 'home',
    showInSidebar: true,
    loader: () => import('../views/scans_list.js'),
  },
  {
    path: '/scans/:id',
    title: 'Scan Overview',
    group: 'Scan',
    icon: 'chart',
    permission: 'findings',
    showInSidebar: false,
    loader: () => import('../views/scan_overview.js'),
  },
  {
    path: '/comments',
    title: 'Comments',
    group: 'Scan',
    icon: 'file-code',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/comments_explorer.js'),
  },
  {
    path: '/scans/:id/comments',
    title: 'Scan Comments',
    group: 'Scan',
    icon: 'file-code',
    permission: 'findings',
    showInSidebar: false,
    loader: () => import('../views/comments_explorer.js'),
  },
  {
    path: '/secrets',
    title: 'Secrets',
    group: 'Scan',
    icon: 'key',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/secrets_view.js'),
  },
  {
    path: '/scans/:id/secrets',
    title: 'Scan Secrets',
    group: 'Scan',
    icon: 'key',
    permission: 'findings',
    showInSidebar: false,
    loader: () => import('../views/secrets_view.js'),
  },
  {
    path: '/risks',
    title: 'Risks',
    group: 'Scan',
    icon: 'alert',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/risks_view.js'),
  },
  {
    path: '/scans/:id/risks',
    title: 'Scan Risks',
    group: 'Scan',
    icon: 'alert',
    permission: 'findings',
    showInSidebar: false,
    loader: () => import('../views/risks_view.js'),
  },
  {
    path: '/health',
    title: 'Health',
    group: 'Analyze',
    icon: 'shield',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/health_view.js'),
  },
  {
    path: '/actions',
    title: 'Fix First',
    group: 'Analyze',
    icon: 'check-circle',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/actions_view.js'),
  },
  {
    path: '/graph',
    title: 'Graph',
    group: 'Analyze',
    icon: 'graph',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/graph_view.js'),
  },
  {
    path: '/cycles',
    title: 'Cycles',
    group: 'Analyze',
    icon: 'refresh',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/cycles_view.js'),
  },
  {
    path: '/dead-code',
    title: 'Dead Code',
    group: 'Analyze',
    icon: 'trash',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/dead_code_view.js'),
  },
  {
    path: '/duplicates',
    title: 'Duplicates',
    group: 'Analyze',
    icon: 'copy',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/duplicates_view.js'),
  },
  {
    path: '/dependencies',
    title: 'Dependencies',
    group: 'Analyze',
    icon: 'database',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/dependencies_view.js'),
  },
  {
    path: '/code',
    title: 'Code Viewer',
    group: 'Analyze',
    icon: 'code',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/code_viewer.js'),
  },
  {
    path: '/code/:id',
    title: 'Code Viewer',
    group: 'Analyze',
    icon: 'code',
    permission: 'findings',
    showInSidebar: false,
    loader: () => import('../views/code_viewer.js'),
  },
  {
    path: '/compare',
    title: 'Compare',
    group: 'Analyze',
    icon: 'sliders',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/compare_scans.js'),
  },
  {
    path: '/batch',
    title: 'Batch Scan',
    group: 'Compare',
    icon: 'layers',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/batch_view.js'),
  },
  {
    path: '/git',
    title: 'Overview',
    group: 'Git',
    icon: 'git-branch',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/git_overview.js'),
  },
  {
    path: '/git/contributors',
    title: 'Contributors',
    group: 'Git',
    icon: 'users',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/contributors_view.js'),
  },
  {
    path: '/git/activity',
    title: 'Activity',
    group: 'Git',
    icon: 'chart',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/activity_view.js'),
  },
  {
    path: '/git/bus-factor',
    title: 'Bus Factor',
    group: 'Git',
    icon: 'shield',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/bus_factor_view.js'),
  },
  {
    path: '/git/branches',
    title: 'Branches',
    group: 'Git',
    icon: 'git-branch',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/branches_view.js'),
  },
  {
    path: '/git/commits',
    title: 'Commits',
    group: 'Git',
    icon: 'clock',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/commits_view.js'),
  },
  {
    path: '/reports',
    title: 'Reports Center',
    group: 'Reports',
    icon: 'file-code',
    permission: 'findings',
    showInSidebar: true,
    loader: () => import('../views/reports_center.js'),
  },
  {
    path: '/reports/preview/:id',
    title: 'Report Preview',
    group: 'Reports',
    icon: 'file-code',
    permission: 'findings',
    showInSidebar: false,
    loader: () => import('../views/report_preview.js'),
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

