// home-inspector.js — the right panel (the inspector) of every page: registered tabs (Notes | How it works | Work |
// Talks to | Tickets), one shown at a time, and a collapse toggle that slides the column shut (CSS animates the width).
// AGE483: it is built once in the app shell (#appMain, beside every tab panel by home-view.js mountSharedChrome), not
// inside Home. One open or closed choice serves every page, except Checks, which starts shut (shared/home-inspector-state.js).
// The `\` key toggles it from anywhere. Work, Talks to and Tickets follow the place last selected on Home and say so.
// PRO146: under 900 px it is a bottom sheet instead: closed by default, opened by a floating button, closed by the
// toggle, Esc or a tap on the backdrop. That state is not saved (the saved key is the desktop column's).

import { inspectorShouldOpen, toggleIsSaved, followNote, FOLLOW_HOME_TABS } from '../../shared/home-inspector-state.js';
import { inspectorKeyToggles } from '../../shared/home-keymap.js';
import { boxPath } from '../../shared/home-areas.js';
import { inspectorTabList, selectedBoxId, getHomeConfig } from './home-state.js';
import { activeMainTab, onMainTabSwitch } from './state.js';
import { rovingTabs, markSelectedTab, isTypingTarget, somethingOnTop } from './home-keys.js';
import { keepFocusAndScroll } from './home-keep.js';

const OPEN_KEY = 'home.inspectorOpen';
const TAB_KEY = 'home.inspectorTab';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage off: still works for this visit */ }
}

const NARROW_QUERY = '(max-width: 900px)';

let refs = null;
let sheetOpen = false;
let narrowMq = null;
let mounted = null; // { id, ctx }
let visit = null; // open or shut by hand during this stay on a page that starts closed (Checks); never saved

/**
 * Build the inspector once.
 * @param {HTMLElement} body #appMain, the grid whose second column is the inspector (it carries data-inspector)
 * @param {(tab: object) => object} makeCtx a fresh ctx for a mounted tab (its subscriptions end on unmount)
 */
export function buildInspector(body, makeCtx) {
  const aside = el('aside', 'hm-inspector app-chrome');
  aside.setAttribute('aria-label', 'Inspector');
  const head = el('div', 'hm-insp-head');
  const tabs = el('div', 'hm-insp-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Inspector tabs');
  rovingTabs(tabs, id => showTab(id));
  const toggle = el('button', 'hm-insp-toggle');
  toggle.type = 'button';
  toggle.dataset.hmKey = 'insp-toggle';
  toggle.setAttribute('aria-controls', 'hmInspPane');
  toggle.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  toggle.addEventListener('click', () => setOpen(body.dataset.inspector !== 'open', { focus: true }));
  head.append(tabs, toggle);
  const pane = el('div', 'hm-insp-pane');
  pane.id = 'hmInspPane';
  const panel = el('div', 'hm-insp-body');
  panel.setAttribute('role', 'tabpanel');
  panel.tabIndex = -1;
  pane.appendChild(panel);
  aside.append(head, pane);
  // Narrow only (CSS hides both on desktop): the floating button that opens the sheet, and the backdrop behind it.
  const openBtn = el('button', 'hm-insp-open');
  openBtn.type = 'button';
  openBtn.dataset.hmKey = 'insp-open-sheet';
  openBtn.setAttribute('aria-controls', 'hmInspPane');
  openBtn.setAttribute('aria-label', 'Show the inspector');
  openBtn.title = 'Show the inspector (\\)';
  openBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>';
  openBtn.addEventListener('click', () => setOpen(true, { focus: true }));
  const backdrop = el('div', 'hm-insp-backdrop');
  backdrop.addEventListener('click', () => setOpen(false, { focus: true }));
  body.append(aside, backdrop, openBtn);
  refs = { body, aside, tabs, toggle, pane, panel, openBtn, makeCtx };
  paintInspectorTabs();
  narrowMq = window.matchMedia(NARROW_QUERY);
  sheetOpen = false;
  visit = null;
  applyState();
  // The first paint has no slide; every change after it animates (inspector.css [data-ready]).
  requestAnimationFrame(() => requestAnimationFrame(() => { body.dataset.ready = ''; }));
  // A new page: a page that starts closed (Checks) is shut on arrival, the rest follow the one saved choice; a shown sheet closes.
  onMainTabSwitch(() => { visit = null; sheetOpen = false; applyState(); redrawFollowing(); });
  // The `\` key, from any page (not while typing, not with a dialog open).
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return;
    if (!inspectorKeyToggles({
      key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey,
      typing: isTypingTarget(e.target), dialogOpen: somethingOnTop(),
    })) return;
    e.preventDefault();
    toggleInspector();
  });
  // Crossing the breakpoint restores the right state for the new width.
  narrowMq.addEventListener('change', () => applyState());
  // Window capture runs before every document-level Esc handler: a shown sheet closes first and nothing else sees the key.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !narrowMq.matches || !sheetOpen) return;
    if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || somethingOnTop()) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false, { focus: true });
  }, true);
  return aside;
}

/** Work, Talks to and Tickets follow the place chosen on Home: off Home, redraw them when the page changes so they say so. */
function redrawFollowing() {
  if (mounted && FOLLOW_HOME_TABS.includes(mounted.id)) redrawInspector();
}

/** Tab buttons, one per registered inspector tab. */
export function paintInspectorTabs() {
  if (!refs) return;
  const list = inspectorTabList();
  const have = [...refs.tabs.children].map(b => b.dataset.id).join('|');
  if (have !== list.map(t => t.id).join('|')) {
    refs.tabs.textContent = '';
    for (const t of list) {
      const b = el('button', 'hm-insp-tab', t.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', 'hmInspPane');
      b.dataset.id = t.id;
      b.dataset.hmKey = `insp-${t.id}`;
      b.addEventListener('click', () => showTab(t.id));
      refs.tabs.appendChild(b);
    }
  }
  const want = load(TAB_KEY, list[0]?.id);
  showTab(list.some(t => t.id === want) ? want : list[0]?.id);
}

function showTab(id, { force = false } = {}) {
  if (!refs || !id) return;
  markSelectedTab(refs.tabs, id);
  const tab = inspectorTabList().find(t => t.id === id);
  if (!tab) return;
  refs.panel.setAttribute('aria-label', tab.label);
  if (mounted?.id === id && !force) return;
  save(TAB_KEY, id);
  mount(tab);
}

function mount(tab) {
  mounted?.ctx._end();
  const ctx = refs.makeCtx(tab);
  mounted = { id: tab.id, ctx };
  refs.panel.textContent = '';
  refs.panel.classList.remove('hm-swap');
  void refs.panel.offsetWidth; // restart the short fade for the new tab
  refs.panel.classList.add('hm-swap');
  tab.render(refs.panel, ctx);
  addFollowNote(tab.id);
}

/** Off Home, a tab that follows the selected place says which place that is, or that none is (AGE483). */
function addFollowNote(id) {
  if (!FOLLOW_HOME_TABS.includes(id) || activeMainTab === 'home') return;
  const box = selectedBoxId();
  const config = getHomeConfig();
  const name = box && config ? boxPath(config, box).pop()?.name || null : null;
  refs.panel.prepend(el('p', 'hm-muted hm-insp-follow', followNote(name)));
}

/** Redraw the shown tab in place (selection change, data refresh): no jump, focus kept. */
export function redrawInspector() {
  if (!refs || !mounted) return;
  const tab = inspectorTabList().find(t => t.id === mounted.id);
  if (!tab) return;
  keepFocusAndScroll(refs.panel, () => {
    refs.panel.textContent = '';
    tab.render(refs.panel, mounted.ctx);
    addFollowNote(tab.id);
  });
}

function applyState({ focus = false } = {}) {
  const narrow = !!narrowMq?.matches;
  paintState(inspectorShouldOpen({ narrow, saved: load(OPEN_KEY, 'open'), sheetOpen, tab: activeMainTab, visit }), narrow, focus);
}

function paintState(open, narrow, focus) {
  refs.body.dataset.inspector = open ? 'open' : 'closed';
  refs.toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  const label = open ? 'Hide the inspector' : 'Show the inspector';
  refs.toggle.setAttribute('aria-label', label);
  refs.toggle.title = `${label} (\\)`;
  refs.tabs.inert = !open;
  refs.pane.inert = !open;
  // A shut sheet is hidden whole (the toggle inside goes with it); a collapsed desktop column keeps its toggle.
  refs.aside.inert = narrow && !open;
  refs.openBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (focus && narrow) (open ? refs.panel : refs.openBtn).focus({ preventScroll: true });
}

/** Open the inspector (the column, or the sheet on a narrow screen), whichever way it is shut. */
export function openInspector() { setOpen(true, { focus: true }); }

/** The `\\` key: open or collapse the inspector, keeping the tab it was on. Focus inside a panel that shuts moves to its toggle. */
export function toggleInspector() {
  if (!refs) return;
  const open = refs.body.dataset.inspector !== 'open';
  const inside = refs.aside.contains(document.activeElement);
  setOpen(open, { focus: inside });
  if (!open && inside && !narrowMq?.matches) refs.toggle.focus();
}

/** Open or collapse the inspector column (or, under 900 px, the bottom sheet, which is never saved); collapsed content is inert. */
export function setOpen(open, { quiet = false, focus = false } = {}) {
  if (!refs) return;
  const narrow = !!narrowMq?.matches;
  if (narrow) sheetOpen = open;
  else if (!toggleIsSaved(activeMainTab)) visit = open;
  else if (!quiet) save(OPEN_KEY, open ? 'open' : 'closed');
  paintState(open, narrow, focus);
}
