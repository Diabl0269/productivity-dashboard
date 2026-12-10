// main.js - Entry point that imports everything and initializes

import { initTheme } from './theme.js';
import { initStateListeners } from './state.js';
import { getHandle, verifyPermission } from './persistence.js';
import { initOverview, refreshOverviewTaskWidgets } from './overview.js';
import { initTasks, loadTaskFromHandle, loadTaskFromHttp, startTasksHttpWatching } from './tasks-main.js';
import { initTaskDetail } from './task-detail.js';
import { initTaskCreate } from './task-create.js';
import { initMemory, loadMemoryFromHandle, loadMemoryFromHttpData, selectMemoryTab, getActiveMemoryTab } from './memory-renderer.js';
import { initGlobalMemory, loadGlobalMemory } from './global-memory.js';
import { initModal } from './memory-modal.js';
import { initInlineEdit } from './inline-edit.js';
import { loadTasksViaHttp, loadMemoryViaHttp } from './http-loader.js';
import { initSearch } from './search.js';
import { initSearchPage } from './search-page.js';
import { initSettings, applyDisplayPrefs, switchSettingsSubtab, getSettingsSubtab } from './settings.js';
import { initProjectsView } from './projects-view.js';
import { initPwa } from './pwa.js';
import { initRouting, flushPendingRoute, parseRoute } from './routing.js';
import { initExternalTabs } from './external-tabs.js';
import { applyFiltersFromUrl, initUrlFiltersEarly, finalizeUrlFiltersAfterTasksLoad } from './url-filters.js';
import { activeMainTab, switchMainTab } from './state.js';
import { taskState, switchTaskView, renderFilteredViews } from './tasks-main.js';
import {
  openTaskDetail, closeTaskDetail, isTaskDetailOpen, getOpenTaskId,
} from './task-detail.js';
import { findTaskByTaskId } from './ticket-types.js';
import {
  selectProject, getSelectedProjectId,
} from './projects-view.js';
import {
  switchGlobalMemorySubtab, getGlobalMemorySubtab,
} from './global-memory.js';
import { homeRouteState, applyHomeRoute, restoreHomeRoute } from './home-state.js';

// Load dashboard config (gitignored — personal quick links, sprints, etc.)
async function loadConfig() {
  try {
    const res = await fetch('../config.json');
    if (res.ok) window.dashboardConfig = await res.json();
  } catch (e) { /* config.json not found — using defaults */ }
  window.dashboardConfig = window.dashboardConfig || {};
}

function renderQuickLinks() {
  const container = document.getElementById('quickLinksList');
  if (!container) return;
  const links = (window.dashboardConfig && window.dashboardConfig.quickLinks) || [];
  if (links.length === 0) {
    container.innerHTML = '<div class="quick-links-empty">Configure quick links in config.json</div>';
    return;
  }
  container.innerHTML = links.map(link => `
    <a href="${link.url}" target="_blank" class="quick-link">
      <span class="quick-link-icon">${link.icon}</span>
      <span>${link.label}</span>
    </a>
  `).join('');
}

// Initialize all modules — config must load first for sprints/links
await loadConfig();
renderQuickLinks();
initExternalTabs();
initTheme();
applyDisplayPrefs(); // before Overview so sprint widget starts hidden if preferred
initStateListeners();
initOverview();
initTasks();
initMemory();
initGlobalMemory();
initModal();
initInlineEdit();
initTaskDetail();
initTaskCreate();
initSearch();
initSearchPage();
initSettings();
initProjectsView();
initPwa();

initRouting({
  activeMainTab: () => activeMainTab,
  switchMainTab,
  switchTaskView,
  openTaskDetail,
  closeTaskDetail,
  isTaskDetailOpen,
  getOpenTaskId,
  findTaskById: (id) => findTaskByTaskId(taskState?.tasks, id),
  selectProject,
  getSelectedProjectId,
  selectMemoryTab,
  getActiveMemoryTab,
  switchSettingsSubtab,
  getSettingsSubtab,
  switchGlobalMemorySubtab,
  getGlobalMemorySubtab,
  getTaskView: () => taskState?.currentView || 'board',
  applyFiltersFromUrl,
  refreshTaskViews: renderFilteredViews,
  getActiveMainTab: () => activeMainTab,
  getHomeRoute: homeRouteState,
  applyHomeRoute,
  restoreHomeRoute,
});

initUrlFiltersEarly();

// PRO171: search and commands, Add note, usage and the running strip are in the app shell, on every page.
import('./home-view.js').then(m => m.mountSharedChrome(document.getElementById('appTools'), document.getElementById('appStrip'))).catch(e => console.error('Shared bar failed to load:', e));

// Auto-restore file handles, fall back to HTTP fetch
let tasksLoaded = false;
let memoryLoaded = false;

// A saved file handle whose file is gone (tasks.json became tasks.d/) or whose permission lapsed after an OS
// update can leave queryPermission/getFile pending for ever, which blocked the HTTP load below (2026-11-30).
// Give each handle step 3 s, then fall through to HTTP.
const withTimeout = (p, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timed out')), 3000))]);

// Try FileSystem API first
try {
  const taskHandle = await withTimeout(getHandle('taskFile'), 'taskFile handle');
  if (taskHandle && await withTimeout(verifyPermission(taskHandle, true), 'taskFile permission')) {
    await withTimeout(loadTaskFromHandle(taskHandle), 'taskFile read');
    const taskState = window.taskState;
    if (taskState && taskState.tasks) {
      refreshOverviewTaskWidgets({ tasks: taskState.tasks });
    }
    tasksLoaded = true;
  }
} catch (e) { console.log('Auto-restore tasks skipped:', e.message); }

try {
  const memHandle = await withTimeout(getHandle('memoryDir'), 'memoryDir handle');
  if (memHandle && await withTimeout(verifyPermission(memHandle), 'memoryDir permission')) {
    await withTimeout(loadMemoryFromHandle(memHandle), 'memoryDir read');
    memoryLoaded = true;
  }
} catch (e) { console.log('Auto-restore memory skipped:', e.message); }

// Fall back to HTTP fetch for anything that didn't load
// The server may still be booting (after a restart or a macOS update); one failed try must not leave the
// page empty for good, so keep retrying in the background until the tasks arrive.
async function tryLoadTasksViaHttp() {
  try {
    const result = await loadTasksViaHttp();
    if (!result) return false;
    loadTaskFromHttp(result.parsed);
    refreshOverviewTaskWidgets(result.parsed);
    startTasksHttpWatching();
    tasksLoaded = true;
    console.log('Tasks loaded via HTTP');
    return true;
  } catch (e) { console.log('HTTP task load failed:', e.message); return false; }
}
if (!tasksLoaded && !(await tryLoadTasksViaHttp())) {
  let delayMs = 2000;
  const retry = async () => {
    if (tasksLoaded || await tryLoadTasksViaHttp()) return;
    delayMs = Math.min(delayMs * 2, 30000);
    setTimeout(retry, delayMs);
  };
  setTimeout(retry, delayMs);
}

if (!memoryLoaded) {
  try {
    const data = await loadMemoryViaHttp();
    if (data) {
      loadMemoryFromHttpData(data);
      memoryLoaded = true;
      console.log('Memory loaded via HTTP');
    }
  } catch (e) { console.log('HTTP memory load failed:', e.message); }
}

// Load global memory (HTTP only, no FileSystem API needed)
try {
  await loadGlobalMemory();
  console.log('Global memory loaded');
} catch (e) { console.log('Global memory load failed:', e.message); }

flushPendingRoute();

const routeAfterLoad = parseRoute();
if (routeAfterLoad.tab === 'projects' && routeAfterLoad.projectId) {
  selectProject(routeAfterLoad.projectId, { fromRoute: true });
}
if (routeAfterLoad.tab === 'memory' && routeAfterLoad.memoryTab) {
  selectMemoryTab(routeAfterLoad.memoryTab, { fromRoute: true });
}
if (routeAfterLoad.tab === 'memory' && routeAfterLoad.memoryTab === 'global' && routeAfterLoad.globalSubtab) {
  switchGlobalMemorySubtab(routeAfterLoad.globalSubtab, { fromRoute: true });
}

if (tasksLoaded) {
  finalizeUrlFiltersAfterTasksLoad({
    shouldRender: routeAfterLoad.tab === 'tasks' || activeMainTab === 'tasks',
    renderFn: renderFilteredViews,
  });
} else {
  finalizeUrlFiltersAfterTasksLoad({ shouldRender: false });
}
