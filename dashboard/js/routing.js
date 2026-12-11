// routing.js — URL ↔ dashboard state (History API, /dashboard/* paths)
import { stripTicketParams, stripLaneParams } from '../../shared/home-ticket-params.js';

const MAIN_TABS = new Set([
  'tasks', 'projects', 'checks', 'metrics', 'memory', 'settings', 'home', 'automations',
]);

// Home tab query keys (home-state.js owns them): the selected box and the project whose map it is.
// `hproject`, not `project`: the Tasks tab's filters already read ?project=.
const HOME_QUERY = { where: 'where', project: 'hproject' };

/**
 * Register an additional tab id as routable (e.g. an iframe-mode external tab from
 * config.json). Must be called before initRouting() parses the initial URL.
 * @param {string} id
 */
export function registerRoutableTab(id) {
  MAIN_TABS.add(id);
}

let routingReady = false;
let applyingRoute = false;

let deps = {
  switchMainTab: null,
  switchTaskView: null,
  openTaskDetail: null,
  closeTaskDetail: null,
  isTaskDetailOpen: null,
  findTaskById: null,
  selectProject: null,
  selectMemoryTab: null,
  switchSettingsSubtab: null,
  switchGlobalMemorySubtab: null,
  applyFiltersFromUrl: null,
  restoreHomeRoute: null,
  refreshTaskViews: null,
  getActiveMainTab: null,
};

/** @returns {string} e.g. "/dashboard" */
export function getBasePath() {
  const m = window.location.pathname.match(/^(.*\/dashboard)\/?/);
  return m ? m[1] : '/dashboard';
}

/**
 * Parse current pathname into a route object.
 * @returns {{
 *   tab: string,
 *   taskView?: 'board'|'list',
 *   taskId?: string,
 *   projectId?: string,
 *   memoryTab?: string,
 *   settingsSubtab?: string,
 *   globalSubtab?: string,
 * }}
 */
export function parseRoute() {
  const base = getBasePath();
  let rest = window.location.pathname;
  if (rest.startsWith(base)) rest = rest.slice(base.length);
  rest = rest.replace(/^\/+|\/+$/g, '');
  const segments = rest ? rest.split('/').filter(Boolean) : [];

  const rawTab = segments[0] || 'home';
  // Legacy: /dashboard/global-memory → /dashboard/memory/global
  // PRO170: the Plan tab is gone; /dashboard/plan and the legacy /dashboard/runplan open Home > Lanes, all projects.
  // PRO172: so is the Overview tab; /dashboard/overview opens Home > Overview. The bare address and any unknown tab open Home.
  const planGone = rawTab === 'plan' || rawTab === 'runplan';
  const overviewGone = rawTab === 'overview';
  const searchGone = rawTab === 'search'; // PRO148: the Search tab is Home > Tickets now
  const tab = rawTab === 'global-memory' ? 'memory'
    : planGone || overviewGone || searchGone ? 'home'
      : rawTab === 'automations' ? 'home'
        : rawTab;
  const route = { tab: MAIN_TABS.has(tab) ? tab : 'home' };

  if (route.tab === 'tasks') {
    if (segments[1] === 'list') route.taskView = 'list';
    else if (segments[1] === 'board') route.taskView = 'board';
    else if (segments[1]) route.taskId = decodeURIComponent(segments[1]);
  }

  // Open ticket modal via ?ticket= on any non-tasks tab (tasks tab uses path segment).
  if (!route.taskId) {
    const ticket = new URLSearchParams(window.location.search).get('ticket');
    if (ticket) route.taskId = decodeURIComponent(ticket);
  }

  if (route.tab === 'projects' && segments[1]) {
    route.projectId = decodeURIComponent(segments[1]);
  } else if (route.tab === 'memory' && segments[1]) {
    route.memoryTab = decodeURIComponent(segments[1]);
    if (route.memoryTab === 'global' && segments[2]) {
      route.globalSubtab = decodeURIComponent(segments[2]);
    }
  } else if (rawTab === 'global-memory') {
    route.memoryTab = 'global';
    if (segments[1]) route.globalSubtab = decodeURIComponent(segments[1]);
  } else if (route.tab === 'settings' && segments[1]) {
    route.settingsSubtab = decodeURIComponent(segments[1]);
  } else if (route.tab === 'home') {
    Object.assign(route, parseHomeRoute(rawTab === 'automations' ? ['home', 'how-it-runs'] : planGone ? ['home', 'lanes'] : searchGone ? ['home', 'tickets'] : overviewGone ? ['home', 'overview'] : segments));
    if (planGone && !route.where) route.allProjects = true; // Plan was never narrowed to a project or place
  }

  return route;
}

/** /dashboard/home/<view>[/edit/<automation>]?where=<box id>&hproject=<slug>. */
function parseHomeRoute(segments) {
  const out = {};
  if (segments[1]) out.homeView = decodeURIComponent(segments[1]);
  if (segments[2] === 'defaults') out.automationDefaults = true;
  if (segments[2] === 'edit' && segments[3]) out.automationId = decodeURIComponent(segments[3]);
  const params = new URLSearchParams(window.location.search || '');
  const where = params.get(HOME_QUERY.where);
  const project = params.get(HOME_QUERY.project);
  if (where) out.where = where;
  if (project) out.homeProject = project;
  return out;
}

/** Build a pathname from a route object (no query/hash). */
export function buildPath(route) {
  const base = getBasePath();
  const tab = route.tab || 'home';
  const parts = [];

  parts.push(tab);

  if (tab === 'tasks') {
    if (route.taskId) parts.push(encodeURIComponent(route.taskId));
    else if (route.taskView === 'list') parts.push('list');
    else if (route.taskView === 'board') parts.push('board');
  } else if (tab === 'projects' && route.projectId) {
    parts.push(encodeURIComponent(route.projectId));
  } else if (tab === 'memory' && route.memoryTab) {
    parts.push(encodeURIComponent(route.memoryTab));
    if (route.memoryTab === 'global' && route.globalSubtab) {
      parts.push(encodeURIComponent(route.globalSubtab));
    }
  } else if (tab === 'settings' && route.settingsSubtab) {
    parts.push(encodeURIComponent(route.settingsSubtab));
  } else if (tab === 'home' && route.homeView) {
    parts.push(encodeURIComponent(route.homeView));
    if (route.automationDefaults) parts.push('defaults');
    else if (route.automationId) parts.push('edit', encodeURIComponent(route.automationId));
  }

  if (parts.length === 0) return `${base}/`;
  return `${base}/${parts.join('/')}`;
}

/** Build query string, embedding ?ticket= when a modal is open off the tasks tab (and Home's ?where=). */
export function buildSearchForRoute(route) {
  const params = new URLSearchParams(window.location.search || '');
  const taskInPath = route.tab === 'tasks' && route.taskId;
  if (taskInPath || !route.taskId) {
    params.delete('ticket');
  } else {
    params.set('ticket', route.taskId);
  }
  const onHome = route.tab === 'home';
  if (!(onHome && route.homeView === 'tickets')) stripTicketParams(params); // the Tickets view's own t* parameters (PRO119)
  if (!(onHome && route.homeView === 'lanes')) stripLaneParams(params); // the Lanes view's filter row, l* parameters (PRO148)
  for (const [key, param] of [['where', HOME_QUERY.where], ['homeProject', HOME_QUERY.project]]) {
    if (onHome && route[key]) params.set(param, route[key]);
    else params.delete(param);
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

/** Read live UI state and produce a route object. */
export function routeFromState() {
  const { activeMainTab } = deps;
  const route = { tab: activeMainTab?.() || 'home' };

  if (deps.isTaskDetailOpen?.()) {
    const id = deps.getOpenTaskId?.();
    if (id) route.taskId = id;
  }

  if (route.tab === 'tasks') {
    const view = deps.getTaskView?.();
    if (view === 'list') route.taskView = 'list';
  } else if (route.tab === 'projects') {
    const pid = deps.getSelectedProjectId?.();
    if (pid) route.projectId = pid;
  } else if (route.tab === 'memory') {
    const mt = deps.getActiveMemoryTab?.();
    if (mt) route.memoryTab = mt;
    if (mt === 'global') {
      const gs = deps.getGlobalMemorySubtab?.();
      if (gs && gs !== 'claude-md') route.globalSubtab = gs;
    }
  } else if (route.tab === 'settings') {
    const st = deps.getSettingsSubtab?.();
    if (st && st !== 'display') route.settingsSubtab = st;
  } else if (route.tab === 'home') {
    Object.assign(route, deps.getHomeRoute?.() || {});
  }

  return route;
}

/**
 * Push or replace the browser URL to match `route`.
 * @param {object} route
 * @param {{ replace?: boolean }} [opts]
 */
export function navigateToRoute(route, opts = {}) {
  if (!routingReady || applyingRoute) return;
  const path = buildPath(route);
  const search = buildSearchForRoute(route);
  const target = path + search;
  const current = window.location.pathname + window.location.search;
  if (target === current) return;
  const state = { dashboardRoute: route };
  if (opts.replace) {
    window.history.replaceState(state, '', target);
  } else {
    window.history.pushState(state, '', target);
  }
}

/** Sync URL from current UI state. */
export function syncUrl(opts = {}) {
  navigateToRoute(routeFromState(), opts);
}

/** Apply a parsed route to the UI (does not change the URL). */
export function applyRoute(route) {
  if (!deps.switchMainTab) return;
  applyingRoute = true;
  try {
    const tab = route.tab || 'home';
    if (tab === 'home') deps.applyHomeRoute?.(route); // before the switch, so the tab opens on the asked view
    deps.switchMainTab(tab, { fromRoute: true });

    if (tab === 'tasks' && route.taskView) {
      deps.switchTaskView?.(route.taskView, { fromRoute: true });
    }

    if (tab === 'projects' && route.projectId) {
      deps.selectProject?.(route.projectId, { fromRoute: true });
    }

    if (tab === 'memory' && route.memoryTab) {
      deps.selectMemoryTab?.(route.memoryTab, { fromRoute: true });
    }

    if (tab === 'memory' && route.memoryTab === 'global' && route.globalSubtab) {
      deps.switchGlobalMemorySubtab?.(route.globalSubtab, { fromRoute: true });
    }

    if (tab === 'settings' && route.settingsSubtab) {
      deps.switchSettingsSubtab?.(route.settingsSubtab, { fromRoute: true });
    }

    if (route.taskId) {
      const task = deps.findTaskById?.(route.taskId);
      if (task) {
        deps.openTaskDetail?.(task, { focusTitle: false, fromRoute: true });
      } else {
        deps.pendingTaskId = route.taskId;
      }
    } else if (deps.isTaskDetailOpen?.()) {
      deps.closeTaskDetail?.({ fromRoute: true });
    }
  } finally {
    applyingRoute = false;
  }
}

/**
 * Open a ticket's modal in place (no page navigation). Used by embedded pages (external-tab
 * iframes) that postMessage {type:'dashboard:open-ticket', id}. False when the id is unknown.
 */
export function openTicketById(id) {
  const task = deps.findTaskById?.(id);
  if (!task) return false;
  deps.openTaskDetail?.(task, { focusTitle: false });
  return true;
}

/** Called after tasks load — opens a task that was in the URL on first paint. */
export function flushPendingRoute() {
  const taskId = deps.pendingTaskId;
  if (!taskId) return;
  deps.pendingTaskId = null;
  const task = deps.findTaskById?.(taskId);
  if (task) {
    applyingRoute = true;
    try {
      deps.openTaskDetail?.(task, { focusTitle: false, fromRoute: true });
    } finally {
      applyingRoute = false;
    }
  }
}

export function isApplyingRoute() {
  return applyingRoute;
}

export function isRoutingReady() {
  return routingReady;
}

/**
 * PRO148: an old Search link (/dashboard/search?q=foo, or #search) opens Home > Tickets with the query in its filter
 * box (`?tq=`), plus the old label/project facets. Rewrites the address in place, before the first route is parsed.
 */
export function migrateSearchAddress() {
  const first = window.location.pathname.slice(getBasePath().length).replace(/^\/+/, '').split('/')[0];
  if (first !== 'search' && window.location.hash !== '#search') return;
  const old = new URLSearchParams(window.location.search || '');
  const next = new URLSearchParams();
  const q = old.get('q');
  if (q) next.set('tq', q);
  const label = (old.get('label') || '').split(',')[0];
  const project = (old.get('project') || '').split(',')[0];
  if (label) next.set('tlabel', label);
  if (project) next.set('tproject', project);
  if (old.get('blocked') === '1') next.set('tblocked', '1');
  const qs = next.toString();
  window.history.replaceState(null, '', `${getBasePath()}/home/tickets${qs ? `?${qs}` : ''}`);
  try { localStorage.removeItem('dashboard.searchPageState'); } catch { /* storage off */ }
}

/**
 * Wire routing. Call once after modules are initialized.
 * @param {object} callbacks — see `deps` keys above plus getters
 */
export function initRouting(callbacks) {
  Object.assign(deps, callbacks);
  deps.pendingTaskId = null;
  migrateSearchAddress();

  const parsed = parseRoute();
  // Home fills what the address leaves out from what it remembers, before anything renders (PRO141).
  const initial = deps.restoreHomeRoute ? deps.restoreHomeRoute(parsed) : parsed;
  applyRoute(initial);
  window.history.replaceState({ dashboardRoute: initial }, '', buildPath(initial) + buildSearchForRoute(initial));

  window.addEventListener('popstate', () => {
    applyRoute(parseRoute());
    deps.applyFiltersFromUrl?.();
    const tab = deps.getActiveMainTab?.() || 'home';
    if (tab === 'tasks') deps.refreshTaskViews?.();
  });

  routingReady = true;
}
