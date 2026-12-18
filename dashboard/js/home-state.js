// home-state.js — Home tab state and its four registries (no DOM; safe to import from any feature module).
//
// Extension points (a feature module imports these, registers at import time, and gets one import
// line in home-registry.js; nothing else in the shell changes):
//   registerHomeView({ id, label, key, render(root, ctx), update?(root, ctx), repaintsOnConfig?, dispose?(root),
//                      saveState?(root) -> json, restoreState?(json) })   restoreState runs just before render
//   registerInspectorTab({ id, label, render(root, ctx) })
//   registerTopBarItem({ id, slot, render(root, ctx) })   slot: 'search' | 'palette' | 'note' | 'usage'
//   registerStripItem({ id, render(root, ctx) })
// A registration with `placeholder: true` gives way to a real one with the same id, whatever the
// import order, so a later ticket never has to delete the placeholder's line.
// The selection ("where") is { project, group, area, part }: kept across views, in the URL as
// ?where=<box id>&hproject=<slug>, cleared by Esc. The view, project, places and each view's scroll and
// folds are also remembered in this browser (shared/home-memory.js, PRO141). See docs/home-page.md.

import { findWhere } from '../../shared/home-config.js';
import { PROJECT_KEY, readMemory, writeMemory, restoredRoute, viewKey } from '../../shared/home-memory.js';

export const TOP_BAR_SLOTS = ['search', 'palette', 'note', 'usage'];
/** Strip items that show on every page (the app shell mounts them), not only on Home (PRO171). */
export const SHARED_STRIP_IDS = Object.freeze(['running']);
export const DEFAULT_HOME_VIEW = 'overview';

const HOME_VIEW_ALIASES = Object.freeze({ automations: 'how-it-runs' });

function resolveHomeViewId(id) { return HOME_VIEW_ALIASES[id] || id; }

const views = new Map();
const inspectorTabs = new Map();
const topBarItems = new Map();
const stripItems = new Map();

function isFn(f) { return typeof f === 'function'; }

function put(map, kind, def) {
  if (!def || typeof def.id !== 'string' || !def.id) throw new Error(`${kind}: "id" is required`);
  if (!isFn(def.render)) throw new Error(`${kind} "${def.id}": "render(root, ctx)" is required`);
  const had = map.get(def.id);
  if (had && !had.placeholder && def.placeholder) return; // a real one already won
  if (had && !had.placeholder && !def.placeholder) {
    console.warn(`${kind} "${def.id}" is registered twice; the first one is kept.`);
    return;
  }
  map.set(def.id, Object.freeze({ ...def, placeholder: !!def.placeholder }));
  notify({ type: 'registry', kind });
}

/** A centre view. `key` (1-9) is its place in the view order, which sets the slide direction; it is no key press (AGE488: pages switch with Cmd+number, from layout.js). */
export function registerHomeView(def) {
  if (!Number.isInteger(def?.key) || def.key < 1 || def.key > 9) {
    throw new Error(`registerHomeView "${def?.id}": "key" should be a whole number 1-9`);
  }
  if (typeof def.label !== 'string' || !def.label) throw new Error(`registerHomeView "${def.id}": "label" is required`);
  put(views, 'registerHomeView', def);
}

/** A tab of the right inspector (shown in registration order). */
export function registerInspectorTab(def) {
  if (typeof def?.label !== 'string' || !def.label) throw new Error(`registerInspectorTab "${def?.id}": "label" is required`);
  put(inspectorTabs, 'registerInspectorTab', def);
}

/** An item in one of the top bar's slots. */
export function registerTopBarItem(def) {
  if (!TOP_BAR_SLOTS.includes(def?.slot)) {
    throw new Error(`registerTopBarItem "${def?.id}": "slot" should be one of ${TOP_BAR_SLOTS.join(', ')}`);
  }
  put(topBarItems, 'registerTopBarItem', def);
}

/** An item of the lower strip (left to right in registration order). */
export function registerStripItem(def) {
  put(stripItems, 'registerStripItem', def);
}

/** Registered views, ordered by key. */
export function homeViews() { return [...views.values()].sort((a, b) => a.key - b.key); }
export function homeView(id) { return views.get(resolveHomeViewId(id)) || null; }
export function inspectorTabList() { return [...inspectorTabs.values()]; }
/** Items of one top bar slot; any real item there hides the slot's placeholder, whatever its id. */
export function topBarItemsIn(slot) {
  const all = [...topBarItems.values()].filter(i => i.slot === slot);
  return all.some(i => !i.placeholder) ? all.filter(i => !i.placeholder) : all;
}
export function stripItemList() { return [...stripItems.values()]; }

// ===== state =====

const EMPTY_WHERE = Object.freeze({ group: null, area: null, part: null });

const state = {
  view: DEFAULT_HOME_VIEW,
  project: null,
  where: EMPTY_WHERE,
  pendingWhere: null, // a ?where= id waiting for the config to load
  home: null, // the /api/home answer for `project`: { config, errors, missing, path, projects, ... }
  automationId: null,
  automationDefaults: false,
  allProjects: false, // PRO170: the old Plan address opened Lanes for every project; any place or project choice ends it
  loading: false,
};

const listeners = new Set();
let urlSync = null;

/**
 * Listen to Home changes. fn({ type }) with type 'view' | 'selection' | 'project' | 'config' |
 * 'tasks' | 'registry'. Returns the unsubscribe function.
 */
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(event) {
  for (const fn of [...listeners]) {
    try { fn(event); } catch (e) { console.error('Home listener failed:', e); }
  }
}

/** home-view.js sets how a change reaches the URL (only while the Home tab shows). */
export function setHomeUrlSync(fn) { urlSync = fn; }
function sync() { urlSync?.(); }

export function getHomeView() {
  const id = resolveHomeViewId(state.view);
  return views.has(id) ? id : (views.has(DEFAULT_HOME_VIEW) ? DEFAULT_HOME_VIEW : homeViews()[0]?.id || DEFAULT_HOME_VIEW);
}
export function getProject() { return state.project; }
export function getHomeData() { return state.home; }
export function getHomeConfig() { return state.home?.config || null; }
export function isHomeLoading() { return state.loading; }

/** The selection: { project, group, area, part } (ids; null when not chosen). */
export function getSelection() {
  return { project: state.project, ...state.where };
}

/** The deepest selected box id (what ?where= holds), or null. */
export function selectedBoxId() {
  return state.where.part || state.where.area || state.where.group || null;
}

export function hasSelection() { return !!selectedBoxId(); }

/** True while Lanes shows every project (opened from /dashboard/plan), until a place or project is chosen. */
export function isAllProjects() { return state.allProjects; }

export function setView(id) {
  id = resolveHomeViewId(id);
  if (!views.has(id) || id === getHomeView()) return;
  state.view = id;
  remember();
  notify({ type: 'view' });
  sync();
}

/**
 * Select a place. `where` is a box id (group, area or part), an object { group, area, part }
 * (the deepest id given wins), or null to clear.
 */
export function setSelection(where) {
  const boxId = typeof where === 'string' ? where
    : where ? (where.part || where.area || where.group || null) : null;
  if (!boxId) return clearSelection();
  const config = getHomeConfig();
  if (!config) { state.pendingWhere = boxId; return; }
  const found = findWhere(config, boxId);
  if (!found) return;
  if (sameWhere(found, state.where)) return;
  state.where = Object.freeze(found);
  state.pendingWhere = null;
  state.allProjects = false;
  remember();
  notify({ type: 'selection' });
  sync();
}

export function clearSelection() {
  state.pendingWhere = null;
  if (!hasSelection()) { remember(); return; }
  state.where = EMPTY_WHERE;
  remember();
  notify({ type: 'selection' });
  sync();
}

function sameWhere(a, b) {
  return a.group === b.group && a.area === b.area && a.part === b.part;
}

/** Switch project: the selection belongs to the old map, so it is cleared. */
const placeByProject = new Map(); // project -> the box id selected there, PRO127; remembered (PRO141)

export function setProject(slug) {
  if (!slug || slug === state.project) return;
  if (state.project) placeByProject.set(state.project, selectedBoxId() || state.pendingWhere);
  state.project = slug;
  state.allProjects = false;
  state.where = EMPTY_WHERE;
  state.pendingWhere = placeByProject.get(slug) || null; // resolved by setHomeData once the config is in
  state.home = null;
  remember();
  notify({ type: 'project' });
  sync();
}

export function setHomeLoading(on) { state.loading = !!on; }

/**
 * Store the /api/home answer, then resolve a ?where= that arrived before it.
 * @returns {string|null} the id of a ?where= that names no box in this map (to tell the user), else null
 */
export function setHomeData(data) {
  state.home = data;
  if (data?.project && !state.project) state.project = data.project;
  let unknown = null;
  const pending = state.pendingWhere;
  state.pendingWhere = null;
  if (pending) {
    const found = findWhere(data?.config, pending);
    if (found) state.where = Object.freeze(found);
    else unknown = pending;
  } else if (hasSelection() && !findWhere(data?.config, selectedBoxId())) {
    state.where = EMPTY_WHERE;
  }
  const quiet = unknown && unknown === restoredPlace; // a remembered place the map has since lost: say nothing
  restoredPlace = null;
  remember();
  notify({ type: 'config' });
  if (unknown) sync();
  return quiet ? null : unknown;
}

// ===== memory (PRO141): shared/home-memory.js holds the rules; this is the only writer =====

let memory = null; // loaded on first use
let restoredPlace = null; // a place taken from memory, not from the address
const storage = () => globalThis.localStorage; // reading it can throw: the helpers and try blocks below catch it

function memo() {
  if (!memory) {
    try { memory = readMemory(storage()); } catch { memory = readMemory(null); }
    for (const [slug, box] of Object.entries(memory.places)) placeByProject.set(slug, box);
  }
  return memory;
}

function saveMemory() {
  try { writeMemory(storage(), memo()); } catch { /* storage off */ }
}

/** Mirror the live view, project and place into storage. Called by every change, Esc included. */
function remember() {
  const m = memo();
  m.view = resolveHomeViewId(state.view);
  if (state.project) {
    placeByProject.set(state.project, selectedBoxId() || state.pendingWhere || null);
    try { storage().setItem(PROJECT_KEY, state.project); } catch { /* storage off */ }
  }
  m.places = Object.fromEntries([...placeByProject].filter(([, box]) => box));
  saveMemory();
}

/** The project last shown in this browser. */
export function rememberedProject() {
  try { return storage().getItem(PROJECT_KEY) || null; } catch { return null; }
}

/**
 * Once, before the first route is applied: fill what the address leaves out from memory, so the first
 * render is already right. Off the Home tab the state is seeded for when the tab is first opened.
 * @returns {object} the route to apply and to show in the address
 */
export function restoreHomeRoute(route) {
  const onHome = route.tab === 'home';
  const asked = onHome ? route : { tab: 'home' };
  const filled = restoredRoute(asked, memo(), rememberedProject());
  restoredPlace = filled.where !== asked.where ? filled.where : null;
  if (onHome) return filled;
  applyHomeRoute(filled);
  return route;
}

/** One view's remembered scroll and extras for a project: { scroll?, extra? }. */
export function getViewMemory(project, view) {
  return memo().views[viewKey(project, view)] || {};
}

export function setViewMemory(project, view, patch) {
  const key = viewKey(project, view);
  memo().views[key] = { ...memory.views[key], ...patch };
  saveMemory();
}

// ===== routing (routing.js reads and applies these through main.js) =====

/** The Home part of the route, including an optional automation editor. */
export function homeRouteState() {
  return {
    homeView: getHomeView(),
    automationId: state.automationId || undefined,
    automationDefaults: state.automationDefaults || undefined,
    where: selectedBoxId() || state.pendingWhere || undefined,
    homeProject: state.project || undefined,
  };
}

export function getAutomationId() { return state.automationId; }
export function isEditingAutomationDefaults() { return state.automationDefaults; }

export function editAutomationDefaults(on = true) {
  state.automationDefaults = !!on;
  if (state.automationDefaults) state.automationId = null;
  notify({ type: 'automation' });
  sync();
}

export function editAutomation(id) {
  const next = id ? String(id) : null;
  if (state.automationId === next) return;
  state.automationDefaults = false;
  state.automationId = next;
  notify({ type: 'automation' });
  sync();
}

/** Apply a parsed route (from the URL or Back/Forward) without writing the URL again. */
export function applyHomeRoute(route) {
  const prevProject = state.project;
  if (route.homeProject && route.homeProject !== state.project) {
    state.project = route.homeProject;
    state.home = null;
  }
  // Kept as asked even before the views register (the registry loads with the tab); getHomeView falls back.
  const view = route.homeView || DEFAULT_HOME_VIEW;
  const viewChanged = view !== state.view;
  state.view = view;
  const nextAutomation = route.homeView === 'how-it-runs' && route.automationId ? route.automationId : null;
  const nextDefaults = route.homeView === 'how-it-runs' && route.automationDefaults === true;
  const automationChanged = nextAutomation !== state.automationId || nextDefaults !== state.automationDefaults;
  state.automationId = nextDefaults ? null : nextAutomation;
  state.automationDefaults = nextDefaults;
  const before = selectedBoxId();
  const allBefore = state.allProjects;
  state.allProjects = route.allProjects === true;
  if (route.where) {
    const found = findWhere(getHomeConfig(), route.where);
    if (found) { state.where = Object.freeze(found); state.pendingWhere = null; } else { state.where = EMPTY_WHERE; state.pendingWhere = route.where; }
  } else {
    state.where = EMPTY_WHERE;
    state.pendingWhere = null;
  }
  if (state.project !== prevProject) notify({ type: 'project' });
  if (viewChanged) notify({ type: 'view' });
  if (automationChanged) notify({ type: 'automation' });
  if (selectedBoxId() !== before || state.allProjects !== allBefore) notify({ type: 'selection' });
  remember();
}

// ===== commands (PRO125; the registry itself is home-commands.js) =====
// registerHomeCommand({ id, title, hint?, keys?, group, run(ctx), when?(ctx), keywords? }): a palette command, and a key when `keys` is set.
export { registerHomeCommand, homeCommands } from './home-commands.js';
