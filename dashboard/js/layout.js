// layout.js — AGE454: the two page layouts (pure, no DOM, importable by node tests).
// 'side' = a left sidebar (the default), 'top' = a short top bar with a More menu. One list of entries
// drives both; an entry is a main tab (state.js switchMainTab) or a Home view (home-state.js setView).

export const LAYOUT_KEY = 'dashboard.layout';
export const LAYOUTS = Object.freeze(['side', 'top']);
export const DEFAULT_LAYOUT = 'side';
/** At or below this width (mobile.css) the sidebar gives way to the top bar. */
export const NARROW_MAX = 768;

export function normalizeLayout(v) {
  return v === 'top' || v === 'side' ? v : DEFAULT_LAYOUT;
}

export function otherLayout(layout) {
  return normalizeLayout(layout) === 'side' ? 'top' : 'side';
}

/** Read the saved choice from a Storage-like object; never throws. */
export function readLayout(storage) {
  try { return normalizeLayout(storage?.getItem(LAYOUT_KEY)); } catch { return DEFAULT_LAYOUT; }
}

/** Save the choice; false when storage is off (the layout still applies for this visit). */
export function writeLayout(storage, layout) {
  try { storage.setItem(LAYOUT_KEY, normalizeLayout(layout)); return true; } catch { return false; }
}

/** The layout actually drawn: a narrow window always gets the top bar. */
export function effectiveLayout(layout, narrow) {
  return narrow ? 'top' : normalizeLayout(layout);
}

/** Label and tooltip of the header toggle. */
export function toggleLabel(layout) {
  return normalizeLayout(layout) === 'side' ? 'Layout: sidebar (click for top bar)' : 'Layout: top bar (click for sidebar)';
}

/** `btnId` is an existing button of index.html (state.js drives its look); the others are built by nav-layout.js. */
export const NAV_ENTRIES = Object.freeze([
  { id: 'home', label: 'Home', tab: 'home', view: 'overview', btnId: 'homeTabBtn' },
  { id: 'checks', label: 'Checks', tab: 'checks', btnId: 'checksTabBtn' },
  { id: 'lanes', label: 'Lanes', tab: 'home', view: 'lanes', btnId: 'navLanesBtn' },
  { id: 'tickets', label: 'Tickets', tab: 'home', view: 'tickets', btnId: 'navTicketsBtn' },
  { id: 'tasks', label: 'Tasks', tab: 'tasks', btnId: 'tasksTabBtn' },
  { id: 'projects', label: 'Projects', tab: 'projects', btnId: 'projectsTabBtn' },
  { id: 'map', label: 'Map', tab: 'home', view: 'map', btnId: 'navMapBtn' },
  { id: 'how-it-runs', label: 'Automations', tab: 'home', view: 'how-it-runs', btnId: 'navHowBtn' }, // PRO187: one Automations page (Home > how-it-runs view; the old tab is gone)
  { id: 'metrics', label: 'Metrics', tab: 'metrics', btnId: 'metricsTabBtn' },
  { id: 'memory', label: 'Memory', tab: 'memory', btnId: 'memoryTabBtn' },
  { id: 'settings', label: 'Settings', tab: 'settings', btnId: 'settingsTabBtn' },
]);

/** Sidebar groups, top to bottom. */
export const SIDE_GROUPS = Object.freeze([
  { label: 'Now', ids: ['home', 'checks', 'lanes'] },
  { label: 'Work', ids: ['tickets', 'tasks', 'projects', 'map'] },
  { label: 'System', ids: ['how-it-runs', 'metrics', 'memory', 'settings'] },
]);

/** The top bar: these in the bar, the rest in the More menu. */
export const TOP_BAR_IDS = Object.freeze(['home', 'checks', 'lanes', 'tickets', 'map', 'how-it-runs', 'metrics']);
export const MORE_IDS = Object.freeze(['projects', 'memory', 'settings']);
/** AGE473: Tasks is part of Tickets in the top bar (the All tickets / Board / List switch); the sidebar keeps both. */
export const TOP_BAR_MERGED = Object.freeze({ tasks: 'tickets' });

/**
 * AGE488: Cmd+number follows the drawn order, one number per page and no bare digits. The sidebar numbers its entries
 * top to bottom (1-9; the rest are reached with Cmd+K); the top bar numbers its entries left to right and gives the
 * More menu the next number (Cmd+8), which opens it.
 */
export const MAX_PAGE_NUMBER = 9;

/** The entry ids a look gives numbers to, in number order (the top bar's More button follows them: see moreNumber). */
export function numberedIds(layout) {
  const ids = normalizeLayout(layout) === 'side' ? SIDE_GROUPS.flatMap(g => g.ids) : [...TOP_BAR_IDS];
  return ids.slice(0, MAX_PAGE_NUMBER);
}

/** The number of the More menu in the top bar (null in the sidebar). */
export function moreNumber(layout) {
  return normalizeLayout(layout) === 'top' && TOP_BAR_IDS.length < MAX_PAGE_NUMBER ? TOP_BAR_IDS.length + 1 : null;
}

/** What Cmd+n does in a look: { id } for a page, { more: true } for the top bar's More menu, or null for no page. */
export function pageForNumber(layout, n) {
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_NUMBER) return null;
  const ids = numberedIds(layout);
  if (n <= ids.length) return { id: ids[n - 1] };
  return n === moreNumber(layout) ? { more: true } : null;
}

/** The number a page wears in a look (null when it has none). */
export function numberForPage(layout, id) {
  const at = numberedIds(layout).indexOf(id);
  return at < 0 ? null : at + 1;
}

/** Cmd (or Ctrl) plus a digit 1-9, nothing else held: the number, else null. */
export function pageNumberFromEvent(e) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) : null;
}

export function navEntry(id) { return NAV_ENTRIES.find(e => e.id === id) || null; }

/**
 * Is this entry the page being shown? A Home view entry also needs Home's current view. In the top bar a merged page
 * lights the entry it is part of.
 */
export function entryActive(entry, { tab, view }, layout = 'side') {
  if (layout === 'top' && entry && TOP_BAR_MERGED[tab]) return entry.id === TOP_BAR_MERGED[tab];
  if (!entry || entry.tab !== tab) return false;
  return entry.view ? entry.view === view : true;
}

/** Shift+L (no other modifier) toggles the layout. */
export function isLayoutKey(e) {
  return e.key === 'L' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;
}

/**
 * Master-detail selection for Checks: keep `current` while it is still listed; when it left, take the ticket that
 * now sits after it (by the old order), else the one before; else the first.
 */
export function nextSelection(prevIds, ids, current) {
  if (!ids.length) return null;
  if (current && ids.includes(current)) return current;
  const at = prevIds.indexOf(current);
  if (at < 0) return ids[0];
  for (let i = at + 1; i < prevIds.length; i++) if (ids.includes(prevIds[i])) return prevIds[i];
  for (let i = at - 1; i >= 0; i--) if (ids.includes(prevIds[i])) return prevIds[i];
  return ids[0];
}
