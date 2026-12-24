// nav-layout.js — AGE454: draws the page navigation from layout.js's one entry list, either as a left sidebar
// (aside#sideNav, layout 'side') or as the top bar (#mainTabToggle plus a More menu, layout 'top'). The buttons are
// the same elements in both: the legacy tab buttons of index.html (state.js keeps their look and Cmd+1-9 working)
// and four built here for Home views; they are moved, never copied. Routing is untouched (routing.js).
// AGE488: Cmd+number switches page in the order the current look draws (layout.js pageForNumber), and each numbered
// button wears its number in a .tab-shortcut badge (shown while Cmd/Ctrl is held: state.js initShortcutReveal).

import { switchMainTab, onMainTabSwitch, activeMainTab } from './state.js';
import { getHomeView, setView, subscribe } from './home-state.js';
import {
  NAV_ENTRIES, SIDE_GROUPS, TOP_BAR_IDS, MORE_IDS, TOP_BAR_MERGED, entryActive, navEntry, pageForNumber, numberForPage, moreNumber, pageNumberFromEvent,
} from './layout.js';
import { currentLayout, LAYOUT_EVENT } from './layout-mode.js';
import { isTypingTarget } from './home-keys.js';

const buttons = new Map(); // entry id -> button
let side = null;
let bar = null;
let more = null; // { wrap, btn, menu }
let rendering = false;

function go(entry) {
  if (entry.view) {
    setView(entry.view); // before the tab switch, so Home draws the right view once
    if (activeMainTab !== 'home') switchMainTab('home');
    else sync();
    return;
  }
  switchMainTab(entry.tab);
}

function buttonFor(entry) {
  let b = document.getElementById(entry.btnId);
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.id = entry.btnId;
    b.textContent = entry.label;
    b.addEventListener('click', () => go(entry));
  } else if (entry.view) {
    // The Home button opens Home's Overview view, not whatever view Home last showed.
    b.addEventListener('click', (e) => { e.stopImmediatePropagation(); go(entry); }, true);
  }
  b.dataset.nav = entry.id;
  if (b.getAttribute('aria-controls')) b.dataset.controls = b.getAttribute('aria-controls');
  return b;
}

/** How a nav button speaks to a screen reader where it sits: a tab in the top bar, a menu item, or a plain link-like button. */
function setMode(b, mode) {
  b.dataset.navMode = mode;
  if (mode === 'tab') {
    b.setAttribute('role', 'tab');
    if (b.dataset.controls) b.setAttribute('aria-controls', b.dataset.controls);
    b.removeAttribute('tabindex');
  } else {
    if (mode === 'item') { b.setAttribute('role', 'menuitem'); b.tabIndex = -1; } else { b.removeAttribute('role'); b.removeAttribute('tabindex'); }
    b.removeAttribute('aria-controls');
    b.removeAttribute('aria-selected');
  }
}

function externalButtons() {
  return [...document.querySelectorAll('.external-tab-btn')];
}

/** Mark the page being shown (state.js has already set .active on its own buttons; Home views need ours). */
export function syncNav() {
  const here = { tab: activeMainTab, view: getHomeView() };
  for (const entry of NAV_ENTRIES) {
    const b = buttons.get(entry.id);
    if (!b) continue;
    const on = entryActive(entry, here, currentLayout());
    b.classList.toggle('active', on);
    if (b.dataset.navMode === 'tab') b.setAttribute('aria-selected', on ? 'true' : 'false');
    else b.removeAttribute('aria-selected');
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  for (const b of externalButtons()) {
    if (b.dataset.navMode !== 'tab') b.removeAttribute('aria-selected');
    if (b.classList.contains('active')) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (more) {
    const inMenu = MORE_IDS.some(id => buttons.get(id)?.classList.contains('active'));
    more.btn.classList.toggle('active', inMenu);
  }
  syncTicketsSwitch(here);
}

// ----- Tickets in the top bar: All tickets (Home's list), Board and List (the Tasks page) as one switch (AGE473) -----

let allTickets = null;

function buildTicketsSwitch() {
  const toggle = document.getElementById('taskViewToggle');
  if (!toggle) return;
  allTickets = document.createElement('button');
  allTickets.type = 'button';
  allTickets.id = 'allTicketsBtn';
  allTickets.textContent = 'All tickets';
  allTickets.addEventListener('click', () => go(navEntry('tickets')));
  toggle.prepend(allTickets);
  for (const id of ['boardViewBtn', 'listViewBtn']) { // tasks-main.js picks the view; from All tickets this also opens the page
    document.getElementById(id)?.addEventListener('click', () => { if (activeMainTab !== 'tasks') switchMainTab('tasks'); });
  }
}

function syncTicketsSwitch({ tab, view }) {
  const toggle = document.getElementById('taskViewToggle');
  if (!toggle || !allTickets) return;
  const top = currentLayout() === 'top';
  const onAll = top && tab === 'home' && view === 'tickets';
  toggle.style.display = tab === 'tasks' || onAll ? 'flex' : 'none';
  allTickets.hidden = !top;
  allTickets.classList.toggle('active', onAll);
  const views = [document.getElementById('boardViewBtn'), document.getElementById('listViewBtn')];
  const on = views.find(b => b?.classList.contains('active'));
  if (onAll && on) { toggle.dataset.last = on.id; on.classList.remove('active'); }
  if (tab === 'tasks' && !on) document.getElementById(toggle.dataset.last || 'boardViewBtn')?.classList.add('active');
}
const sync = syncNav;

// ----- sidebar -----

function renderSide() {
  side.textContent = '';
  for (const group of SIDE_GROUPS) {
    const wrap = document.createElement('div');
    wrap.className = 'sn-group';
    wrap.setAttribute('role', 'group');
    const head = document.createElement('div');
    head.className = 'sn-head';
    head.id = `snHead-${group.label.toLowerCase()}`;
    head.textContent = group.label;
    wrap.setAttribute('aria-labelledby', head.id);
    wrap.appendChild(head);
    for (const id of group.ids) { const b = buttons.get(id); setMode(b, 'plain'); b.hidden = false; wrap.appendChild(b); }
    side.appendChild(wrap);
  }
  const ext = externalButtons();
  if (ext.length) {
    const wrap = document.createElement('div');
    wrap.className = 'sn-group';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Links');
    const head = document.createElement('div');
    head.className = 'sn-head';
    head.textContent = 'Links';
    head.setAttribute('aria-hidden', 'true');
    wrap.appendChild(head);
    for (const b of ext) { setMode(b, 'plain'); wrap.appendChild(b); }
    side.appendChild(wrap);
  }
}

function onSideKeys(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const items = [...side.querySelectorAll('button')];
  const at = items.indexOf(document.activeElement);
  if (at < 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next].focus();
}

// ----- top bar and its More menu -----

function menuItems() { return [...more.menu.querySelectorAll('button')]; }

function placeMenu() {
  const { menu, btn } = more;
  menu.style.left = '0px';
  menu.style.top = '0px';
  const origin = menu.getBoundingClientRect(); // header's backdrop-filter makes it the box position:fixed measures from
  const b = btn.getBoundingClientRect();
  const left = Math.max(8, Math.min(b.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
  menu.style.left = `${left - origin.left}px`;
  menu.style.top = `${b.bottom + 6 - origin.top}px`;
}

export function openMore(focusFirst = false) {
  if (!more) return;
  placeMenu();
  more.wrap.dataset.open = 'true';
  more.btn.setAttribute('aria-expanded', 'true');
  if (focusFirst) menuItems()[0]?.focus();
}

export function closeMore(refocus = false) {
  if (!more || more.wrap.dataset.open !== 'true') return;
  delete more.wrap.dataset.open;
  more.btn.setAttribute('aria-expanded', 'false');
  if (refocus) more.btn.focus();
}

function buildMore() {
  const wrap = document.createElement('div');
  wrap.className = 'nav-more';
  wrap.setAttribute('role', 'presentation');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'navMoreBtn';
  btn.className = 'nav-more-btn';
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-controls', 'navMoreMenu');
  const caret = Object.assign(document.createElement('span'), { className: 'nav-more-caret', textContent: '▾' });
  caret.setAttribute('aria-hidden', 'true');
  btn.append('More', caret);
  const menu = document.createElement('div');
  menu.id = 'navMoreMenu';
  menu.className = 'nav-more-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'More pages');
  wrap.append(btn, menu);
  more = { wrap, btn, menu };
  btn.addEventListener('click', () => (wrap.dataset.open === 'true' ? closeMore() : openMore()));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMore(); const items = menuItems(); (e.key === 'ArrowUp' ? items[items.length - 1] : items[0])?.focus(); }
    else if (e.key === 'Escape') closeMore();
  });
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) closeMore(); });
  menu.addEventListener('keydown', (e) => {
    const items = menuItems();
    const at = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMore(true); return; }
    if (e.key === 'Tab') { closeMore(); return; }
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % items.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    items[next].focus();
  });
  document.addEventListener('pointerdown', (e) => { if (!wrap.contains(e.target)) closeMore(); });
  window.addEventListener('resize', () => closeMore());
}

function renderTop() {
  if (!more) buildMore();
  more.menu.textContent = '';
  const ext = externalButtons();
  bar.textContent = '';
  for (const id of TOP_BAR_IDS) { const b = buttons.get(id); setMode(b, 'tab'); bar.appendChild(b); }
  for (const id of Object.keys(TOP_BAR_MERGED)) { const b = buttons.get(id); setMode(b, 'plain'); b.hidden = true; bar.appendChild(b); } // names its page's panel and serves Cmd+K
  for (const id of MORE_IDS) { const b = buttons.get(id); setMode(b, 'item'); more.menu.appendChild(b); }
  bar.appendChild(more.wrap);
  for (const b of ext) { setMode(b, 'tab'); bar.appendChild(b); }
}

const MOD_KEY_LABEL = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+';

function badge(btn, n) {
  if (!btn) return;
  btn.querySelector(':scope > .tab-shortcut')?.remove();
  if (n == null) return;
  const kbd = document.createElement('kbd');
  kbd.className = 'tab-shortcut';
  kbd.textContent = `${MOD_KEY_LABEL}${n}`;
  kbd.setAttribute('aria-hidden', 'true');
  btn.appendChild(kbd);
}

/** Put each button's Cmd number on it for the look being drawn: pages in the sidebar; bar pages and More in the top bar. */
function paintBadges() {
  const layout = currentLayout();
  for (const entry of NAV_ENTRIES) badge(buttons.get(entry.id), numberForPage(layout, entry.id));
  if (more) badge(more.btn, moreNumber(layout));
}

/** Cmd/Ctrl + 1-9 goes to the page at that number in the drawn order (More opens its menu). */
function onPageNumberKey(e) {
  const n = pageNumberFromEvent(e);
  if (n == null || isTypingTarget(e.target)) return;
  const hit = pageForNumber(currentLayout(), n);
  if (!hit) return;
  e.preventDefault();
  if (hit.more) { if (more?.wrap.dataset.open === 'true') closeMore(true); else openMore(true); return; }
  go(navEntry(hit.id));
}

/** Draw the nav for the current layout. Keeps keyboard focus on the same button when it moves. */
export function renderNav() {
  if (!side || !bar) return;
  rendering = true;
  const focused = document.activeElement;
  const keep = focused && (focused.dataset?.nav || focused.id === 'navMoreBtn') ? focused : null;
  closeMore();
  if (currentLayout() === 'side') renderSide(); else renderTop();
  if (keep && document.activeElement !== keep && keep.isConnected) keep.focus({ preventScroll: true });
  paintBadges();
  sync();
  rendering = false;
}

/** Build the buttons, draw the nav, and keep it in step with tab and view changes from anywhere. */
export function initNavLayout() {
  side = document.getElementById('sideNav');
  bar = document.getElementById('mainTabToggle');
  if (!side || !bar) return;
  for (const entry of NAV_ENTRIES) buttons.set(entry.id, buttonFor(entry));
  buildTicketsSwitch();
  side.addEventListener('keydown', onSideKeys);
  document.addEventListener('keydown', onPageNumberKey);
  renderNav();
  onMainTabSwitch(sync);
  subscribe((e) => { if (e.type === 'view' || e.type === 'registry') sync(); });
  window.addEventListener(LAYOUT_EVENT, renderNav);
  // Tabs from config.json (external-tabs.js) add their buttons to #mainTabToggle; the sidebar takes them over.
  new MutationObserver(() => {
    if (!rendering && currentLayout() === 'side' && bar.querySelector('.external-tab-btn')) renderNav();
  }).observe(bar, { childList: true });
}
