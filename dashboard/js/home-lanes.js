// home-lanes.js — Home's Lanes view (PRO118): everything the Plan tab does, in Home's centre zone, narrowed
// to the selected place. Same pipeline (toDoc -> computeRunPlan, in run-plan-page.js preparePlan) with this view's
// own ctx, so folds and pending focus never leak between pages. Also the strip's "For you" item.
//
// AGE474: Lanes is the run order. What waits for the person is on the Checks page: a line here says how many and opens
// it. The sidebar layout has three sections (Ready, Auto queue, Lanes), closed until opened, with Open all / Close all;
// the top bar layout has one Up next list (up-next-ui.js) and the Lanes section, closed until opened.
//
// The place filter comes from ONE function, placeScope(): `?hmEpics=ID1,ID2` in the address forces a
// set (a link or test hook; kept for the session until Clear, even when a tab switch drops it from the
// address); else ./home-where.js selectedEpicIds(ctx), the selected place; else the Home project's tickets.
//
// PRO148: the page is easy to manage. Each section folds from its heading (the shared fold arrow of Home > How it runs;
// what is open is remembered in localStorage). A filter row under the section nav (text, State chips, Lane, Model;
// shared/lanes-filter.js, kept in the address as lq, lstate, llane, lmodel) narrows every section at the DATA level: the
// filter picks ticket ids from the Home Tickets rows (one state per ticket, so the chips mean what they mean there) and
// shared/plan-scope.js drops everything else from the plan and the Auto queue before the Plan
// renderers draw it, so no renderer needed a hook and no rendered item is hidden by DOM. A redraw (new tasks data, a
// tick, a filter, a closed ticket window) keeps the centre zone's scroll offset and the focused control.

import { registerHomeView, registerStripItem, getHomeView } from './home-state.js';
import { rememberReturn } from './home-jump.js';
import { scopePlan, scopeLine, scopeTest, epicsFromSearch, combineTests } from '../../shared/plan-scope.js';
import {
  DEFAULT_LANE_FILTER, laneFilterOn, laneFilterIds, laneStateCounts, laneSummary, laneOptions, modelOptions, laneCounts,
} from '../../shared/lanes-filter.js';
import { parseLaneParams, hasLaneParams, withLaneParams } from '../../shared/home-ticket-params.js';
import { parseFoldMap } from '../../shared/home-folds.js';
import { createFoldSet, makeFoldable } from './home-folds.js';
import { getRows } from './home-tickets-data.js';
import { renderFilterRow } from './home-lanes-filter.js';
import { isTaskDetailOpen } from './task-detail.js';
import { isTaskCreateOpen } from './task-create.js';
import { needsYou } from '../../shared/home-needs-you.js';
import { checksPageItems, checksPageCount } from '../../shared/open-checks.js';
import { holdForData, lanesDataReady } from './loading.js';
import { hideFinished } from './hide-finished-switch.js';
import { openChecksPage } from './checks-view.js';
import { bulkButtons } from './checks-layout.js';
import { currentLayout, LAYOUT_EVENT } from './layout-mode.js';
import { selectedEpicIds, projectScopeOf, scopeIds, selectedPlaceName } from './home-where.js';
import { fillEpicEstimates } from './ticket-cost-ui.js';
import { renderNextStartLine } from './next-start-line.js';
import { createPlanCtx, preparePlan, renderPlanAutoQueue, renderPlanReady, renderPlanUpNext, restoreAutoFocus } from './run-plan-page.js';
import { renderRules, renderLegend, renderTotals, renderTracks, renderDoneNote } from './run-plan-lanes.js';
import { installHover, hidePreview } from './run-plan-hover.js';
import { el, makeToast } from './run-plan-util.js';

const SECTIONS = {
  side: [['ready', 'Ready'], ['auto', 'Auto queue'], ['lanes', 'Lanes']],
  top: [['upnext', 'Up next'], ['lanes', 'Lanes']],
};
const FOLD_IDS = SECTIONS.side.map(([id]) => id); // Up next never folds: it is the page
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const FOLD_KEY = 'ch.home.lanes.open'; // AGE474: a new key, so a map saved when sections started open does not open them
const isTyping = (n) => !!n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || n.isContentEditable);
const somethingOnTop = () => isTaskDetailOpen() || isTaskCreateOpen() || !!document.querySelector('dialog[open], .modal-overlay.visible, .modal.visible');

// ===== the filter row's state and the folds' memory =====

let lf = { ...DEFAULT_LANE_FILTER }; // the filter; the address is where it survives a reload
let filterTimer = 0;
let swapNext = false; // the next draw cross-fades (a filter changed)
let foldMap = null; // { [section id]: open }, from localStorage

function foldsOpen() {
  if (!foldMap) {
    let raw = null;
    try { raw = localStorage.getItem(FOLD_KEY); } catch { /* storage blocked: all closed */ }
    foldMap = parseFoldMap(raw, FOLD_IDS);
  }
  return foldMap;
}

function rememberFold(id, open) {
  foldsOpen()[id] = open;
  try { localStorage.setItem(FOLD_KEY, JSON.stringify(foldMap)); } catch { /* not remembered */ }
}

function writeLaneUrl() {
  const url = new URL(window.location.href);
  const search = withLaneParams(window.location.search, lf);
  if (search === url.search) return;
  window.history.replaceState(window.history.state, '', url.pathname + search + url.hash);
}

/** Change the filter ({ text, states, toggleState, lane, model } or { clear }), write the address and draw again. */
function applyFilter(patch, { debounce = false } = {}) {
  const next = { ...lf };
  if (patch.clear) Object.assign(next, DEFAULT_LANE_FILTER, { states: [] });
  if ('text' in patch) next.text = patch.text;
  if ('states' in patch) next.states = patch.states;
  if (patch.toggleState) next.states = next.states.includes(patch.toggleState) ? next.states.filter(s => s !== patch.toggleState) : [...next.states, patch.toggleState];
  if ('lane' in patch) next.lane = patch.lane;
  if ('model' in patch) next.model = patch.model;
  lf = next;
  clearTimeout(filterTimer);
  const go = () => { writeLaneUrl(); swapNext = true; mounted?.ctx.redraw(); };
  if (debounce) filterTimer = setTimeout(go, 160);
  else go();
}

// ===== the place filter (the one place the selection module is read) =====

let forcedIds = null; // the last ?hmEpics= set, until Clear

/** "Kitchen › Oven" style name of the selected place, or ''. */

/** The epics to show: { set: Set<string>, place, forced } or null for everything. */
function placeScope(ctx) {
  forcedIds = epicsFromSearch(window.location.search) || forcedIds;
  if (forcedIds) return { set: forcedIds, place: 'the linked epics', forced: true };
  if (ctx.allProjects?.()) return null; // PRO170: opened from the old Plan address: every project, no place
  const set = selectedEpicIds(ctx) || null;
  if (set) return { set, place: selectedPlaceName(ctx) || 'the selected place', forced: false };
  // No place: the Home project's tickets (shared/home-scope.js, the rule of every Home view); no "Showing" line.
  const project = projectScopeOf(ctx)?.ids || null;
  return project ? { set: project, place: null, forced: false } : null;
}

/** Drop ?hmEpics= from the address (keeps the rest) and draw again. */
function clearForced(redraw) {
  const url = new URL(window.location.href);
  forcedIds = null;
  url.searchParams.delete('hmEpics');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  redraw();
}

// ===== the view =====

let mounted = null; // { root, ctx, page, cleanup: [] } of the mounted Lanes view
let pendingSection = null; // a section to scroll to after the next draw (from the strip)
let restoredFolds = null; // what saveState kept, for the next render (PRO141)
let lastNextStart = { key: '', text: '' }; // per project and place, so a switch never shows another's line

/** A section of the view; the nav scrolls to it and focuses it (each block inside keeps the Plan tab's own heading). */
function section(id, label) {
  const sec = el('div', 'hl-sec');
  sec.dataset.hlSec = id;
  sec.tabIndex = -1;
  sec.setAttribute('role', 'region');
  sec.setAttribute('aria-label', label);
  return sec;
}

function scrollToSection(root, id, { focus = true } = {}) {
  const sec = root.querySelector(`[data-hl-sec="${id}"]`);
  if (!sec) return;
  sec._hlFold?.setOpen(true); // a link or the nav goes to what it names: unfold the section first
  sec.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  if (focus) sec.focus({ preventScroll: true });
  markNav(root, id);
}

// What a link names, as a section of the layout being drawn.
const HEADS = { ready: 'ready', 'auto-queue': 'auto', running: 'lanes' };
const sectionNamed = focus => (currentLayout() === 'top' && focus !== 'running' ? 'upnext' : HEADS[focus]);

document.addEventListener('hm:open', (e) => {
  const { view, focus } = e.detail || {};
  if (view !== 'lanes' || !focus) return;
  if (!HEADS[focus]) return;
  pendingSection = sectionNamed(focus);
  requestAnimationFrame(() => {
    if (pendingSection && mounted?.root.querySelector('[data-hl-sec]')) { scrollToSection(mounted.root, pendingSection); pendingSection = null; }
  });
});

function markNav(root, id) {
  root.querySelectorAll('.hl-nav-btn').forEach(b => b.setAttribute('aria-current', b.dataset.sec === id ? 'true' : 'false'));
}

/** Sticky section nav: one Tab stop, arrows move between buttons, Enter/click scrolls to the section. */
function renderNav(root, counts, folds) {
  const nav = el('nav', 'hl-nav');
  nav.setAttribute('aria-label', 'Sections of the Lanes view');
  if (currentLayout() === 'top') return nav; // two sections: only the filter row goes in
  const row = el('div', 'hl-nav-row'); // on a phone only this row stays sticky (home-lanes.css); the filter row scrolls
  nav.appendChild(row);
  const buttons = SECTIONS.side.map(([id, label], i) => {
    const b = el('button', 'hl-nav-btn');
    b.type = 'button';
    b.dataset.sec = id;
    b.dataset.hmKey = `hl-nav-${id}`;
    b.tabIndex = i === 0 ? 0 : -1;
    b.setAttribute('aria-current', 'false');
    b.append(el('span', null, label), el('span', 'hl-nav-count', String(counts[id] ?? 0)));
    b.addEventListener('click', () => scrollToSection(root, id));
    row.appendChild(b);
    return b;
  });
  const bulk = bulkButtons(() => folds.setAll(true), () => folds.setAll(false), { open: 'Open every section', close: 'Close every section' });
  bulk.querySelectorAll('button').forEach((b) => { b.dataset.hmKey = `hl-${b.dataset.ckBulk}`; });
  row.appendChild(bulk);
  nav.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % buttons.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buttons.length - 1;
    if (next == null) return;
    e.preventDefault();
    e.stopPropagation();
    buttons.forEach((b, j) => { b.tabIndex = j === next ? 0 : -1; });
    buttons[next].focus();
  });
  return nav;
}

/** "Showing Mixer: 4 of 61 epics. Clear" (only while a filter is on). */
function renderScopeLine(ctx, scope, shown, total) {
  const p = el('p', 'hl-scope');
  p.setAttribute('role', 'status');
  p.appendChild(document.createTextNode(`${scopeLine({ place: scope.place, shown, total })} `));
  const clear = el('button', 'rp-btn hl-scope-clear', 'Clear');
  clear.type = 'button';
  clear.dataset.hmKey = 'hl-scope-clear';
  clear.addEventListener('click', () => (scope.forced ? clearForced(ctx.redraw) : ctx.clearSelection()));
  p.appendChild(clear);
  return p;
}

/** The next-start line keeps its last text while it asks again, so a poll does not shift the page. */
function nextStartLine(key, shows) {
  const p = renderNextStartLine(shows);
  if (!p.textContent && lastNextStart.key === key) p.textContent = lastNextStart.text;
  new MutationObserver(() => { lastNextStart = { key, text: p.textContent }; }).observe(p, { childList: true, characterData: true, subtree: true });
  return p;
}

/** A section's heading row (the fold arrow, the label and its count) is made by makeFoldable around `sec`'s content. */
function foldSection(sec, id, label, count, folds) {
  const title = el('h2', 'hl-sec-title');
  title.append(el('span', null, label), el('span', 'hl-sec-count', String(count)));
  let handle = null;
  handle = makeFoldable(sec, {
    label, set: folds, key: `lanes-${id}`, titleEl: title, open: foldsOpen()[id],
    onToggle: () => { if (handle) rememberFold(id, handle.isOpen()); },
  });
  sec._hlFold = handle;
  sec.querySelector(':scope > .hr-fold-row')?.classList.add('hl-sec-head');
}

/** Open Checks from a link here; Esc there comes back to it. */
function toChecks(link) {
  const from = getHomeView();
  openChecksPage();
  rememberReturn('checks', link.dataset.hmKey, from);
}

/** "46 things need you: open Checks". The number is the Checks page's own (its heading), whatever place is selected here. */
function needsLine(doc) {
  const n = checksPageCount(checksPageItems(doc, { hideAllTicked: hideFinished() })).items;
  const p = el('p', 'hl-needs', n ? `${n} ${n === 1 ? 'thing needs' : 'things need'} you: ` : 'Nothing needs you right now. ');
  const b = el('button', 'ht-linkbtn', 'open Checks');
  b.type = 'button';
  b.dataset.hmKey = 'hl-open-checks';
  b.addEventListener('click', () => toChecks(b));
  p.appendChild(b);
  return p;
}

function draw(root, ctx, page, { animate = false } = {}) {
  const scroller = root.closest('.hm-centre');
  const keepTop = scroller ? scroller.scrollTop : 0; // PRO148: a redraw never jumps the page
  // PRO177: one placeholder until the first data; a view that has drawn never goes back to it.
  const held = !!root.querySelector('.load-wait');
  if (!mounted?.drawn && holdForData(root, lanesDataReady(ctx.state(), ctx.home()), 'Loading lanes')) return;
  if (mounted) mounted.drawn = true;
  root.textContent = '';
  const wrap = el('div', 'hl' + ((animate || swapNext || held) && !reducedMotion() ? ' hl-swap' : ''));
  swapNext = false;
  root.appendChild(wrap);
  installHover(wrap, ctx.state);
  hidePreview();
  const state = ctx.state();
  if (!state?.tasks) {
    wrap.appendChild(el('p', 'rp-empty', 'Load tasks to see the lanes.'));
    return;
  }
  const { plan: whole } = preparePlan(page, wrap, state);
  const scope = placeScope(ctx);
  const set = scope?.set || null;

  // PRO148: the filter row picks ticket ids from the Home Tickets rows of this place; the plan is narrowed to them (data level).
  let rows = [];
  try {
    const all = getRows(ctx);
    const inPlace = set ? scopeTest(page.doc, set) : null;
    rows = inPlace ? all.filter(r => inPlace(r.id)) : all;
  } catch (e) { console.error('Lanes: the ticket rows failed', e); }
  const ids = laneFilterIds(rows, lf);
  const only = ids ? id => ids.has(id) : null;
  const placePlan = scopePlan(whole, page.doc, set);
  const plan = scopePlan(whole, page.doc, set, only);
  const shows = set || only ? combineTests(page.doc, set, only) : undefined;
  const filtering = laneFilterOn(lf);
  const autoCount = (whole.readiness || []).filter(r => r.auto && (!shows || shows(r.id))).length;
  const readyCount = (plan.readiness || []).filter(r => r.ready).length;

  const folds = createFoldSet();
  const top = currentLayout() === 'top';
  wrap.dataset.layout = top ? 'top' : 'side';
  wrap.appendChild(needsLine(page.doc));
  const nav = renderNav(wrap, { ready: readyCount, auto: autoCount, lanes: plan.lanes.length }, folds);
  const laneChoices = laneOptions(placePlan.lanes);
  const bar = renderFilterRow({
    f: lf, counts: laneStateCounts(rows, lf), lanes: laneChoices, models: modelOptions(rows),
    on: { onChange: applyFilter, onLeave: () => { document.activeElement?.blur?.(); root.focus({ preventScroll: true }); } },
  });
  nav.appendChild(bar.el);
  wrap.appendChild(nav);
  const { shown, total } = laneCounts(rows, lf);
  wrap.appendChild(renderFilterLine(laneSummary({ shown, total, f: lf, laneName: laneChoices.find(([v]) => v === lf.lane)?.[1] || '' }), filtering));
  if (scope?.place) wrap.appendChild(renderScopeLine(ctx, scope, (plan.readiness || []).length, (whole.readiness || []).length));

  const nextStart = () => nextStartLine(`${ctx.allProjects?.() ? '*' : ctx.project?.() || ''}|${scope?.place || ''}`, shows);
  if (top) {
    const upNext = section('upnext', 'Up next');
    const title = el('h2', 'hl-sec-title');
    title.append(el('span', null, 'Up next'), el('span', 'hl-sec-count', `${autoCount} on Auto, ${readyCount} ready`));
    upNext.append(title, nextStart(), renderPlanUpNext(page, whole.readiness || [], shows));
    wrap.appendChild(upNext);
  } else {
    const ready = section('ready', 'Ready');
    ready.appendChild(renderPlanReady(page, plan.readiness || []));
    foldSection(ready, 'ready', 'Ready', readyCount, folds);
    const auto = section('auto', 'Auto queue');
    auto.append(nextStart(), renderPlanAutoQueue(page, whole.readiness || [], shows));
    foldSection(auto, 'auto', 'Auto queue', autoCount, folds);
    wrap.append(ready, auto);
  }

  const lanes = section('lanes', 'Lanes');
  if (!plan.lanes.length) {
    lanes.appendChild(el('p', 'rp-empty', filtering ? 'No lane has work that matches these filters.' : scope?.place ? 'No lane has work in this place.' : 'No epic is in progress or Ready, and none is pinned.'));
  } else {
    lanes.appendChild(renderRules(plan));
    lanes.appendChild(renderLegend());
    if (plan.totals) {
      const totals = renderTotals(plan.totals);
      if (set || only) totals.textContent = `All projects: ${totals.textContent}`; // a check on the whole plan, not this view
      lanes.appendChild(totals);
    }
    lanes.appendChild(renderTracks(page, plan.lanes, plan.picks));
    if (plan.doneEpics.length) lanes.appendChild(renderDoneNote(plan.doneEpics));
  }
  wrap.appendChild(lanes);
  // Each section folds from a heading row (PRO148); the Plan renderers' own titles inside are hidden by home-lanes.css.
  foldSection(lanes, 'lanes', 'Lanes', plan.lanes.length, folds);
  fillEpicEstimates(wrap);
  restoreAutoFocus(page, wrap);
  if (scroller) scroller.scrollTop = keepTop;
  const stuck = nav.querySelector('.hl-nav-row');
  const setNavHeight = () => wrap.style.setProperty('--hl-nav-h', `${nav.offsetHeight || stuck?.offsetHeight || 0}px`); // nav is display: contents on a phone
  setNavHeight();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(setNavHeight).observe(nav);
  if (pendingSection) {
    const id = pendingSection;
    pendingSection = null;
    requestAnimationFrame(() => scrollToSection(wrap, id));
  }
}

/** The filter row's line in words ("Showing 4 of 19 tickets: lane Frontend, model sonnet.") and its Clear filters button. */
function renderFilterLine(text, filtering) {
  const p = el('p', 'hl-scope hl-filter-line');
  p.setAttribute('role', 'status');
  p.appendChild(document.createTextNode(text));
  if (filtering) {
    const clear = el('button', 'ht-linkbtn', 'Clear filters');
    clear.type = 'button';
    clear.dataset.hmKey = 'hl-filters-clear';
    clear.addEventListener('click', () => applyFilter({ clear: true }));
    p.appendChild(clear);
  }
  return p;
}

/** Track which section is at the top of the centre zone and mark it in the nav. */
function watchScroll(root) {
  const scroller = root.closest('.hm-centre');
  if (!scroller) return () => {};
  let raf = 0;
  const onScroll = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const nav = root.querySelector('.hl-nav');
      const line = (nav?.getBoundingClientRect().bottom ?? scroller.getBoundingClientRect().top) + 8;
      let current = SECTIONS.side[0][0];
      root.querySelectorAll('[data-hl-sec]').forEach((s) => { if (s.getBoundingClientRect().top <= line) current = s.dataset.hlSec; });
      markNav(root, current);
    });
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  return () => scroller.removeEventListener('scroll', onScroll);
}

/** Home's renderHomeView keeps a mounted view as it is: draw again when the Home tab is shown. */
function watchTabShown(ctx) {
  const panel = document.getElementById('homePanel');
  if (!panel || typeof MutationObserver === 'undefined') return () => {};
  let was = panel.classList.contains('active');
  const obs = new MutationObserver(() => {
    const now = panel.classList.contains('active');
    if (now && !was) ctx.redraw();
    was = now;
  });
  obs.observe(panel, { attributes: true, attributeFilter: ['class'] });
  return () => obs.disconnect();
}

registerHomeView({
  id: 'lanes',
  label: 'Lanes',
  key: 3,
  repaintsOnConfig: true,
  render(root, ctx) {
    const page = createPlanCtx({
      getState: ctx.state,
      toast: makeToast('homeLanesToast'),
      openTicket: ctx.openTicket,
      redraw: () => ctx.redraw(),
      surface: 'home',
      keyPrefix: 'home:',
      idPrefix: 'hl-',
      scopes: { ready: ':is(.rp-ready, .un)' },
    });
    if (restoredFolds) {
      page.ui.openDrawer = restoredFolds.openDrawer || null;
      restoredFolds = null;
    }
    // The filter comes from the address; with none there (a tab switch drops it) the last one is written back.
    if (hasLaneParams(window.location.search)) lf = parseLaneParams(window.location.search);
    else writeLaneUrl();
    root.setAttribute('data-hm-claims-slash', ''); // the command palette leaves "/" to this view's filter box
    mounted = { root, ctx, page, cleanup: [() => clearTimeout(filterTimer)], lastSel: JSON.stringify(ctx.selection?.() || {}) + window.location.search };
    draw(root, ctx, page);
    const onKey = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (!root.isConnected || root.classList.contains('hm-leave') || !document.getElementById('homePanel')?.classList.contains('active')) return;
      if (isTyping(e.target) || somethingOnTop()) return;
      const box = root.querySelector('.hl-search');
      if (!box) return;
      e.preventDefault();
      box.focus();
      box.select();
    };
    document.addEventListener('keydown', onKey);
    const onLayout = () => { if (mounted?.root === root) { swapNext = true; ctx.redraw(); } };
    window.addEventListener(LAYOUT_EVENT, onLayout);
    mounted.cleanup.push(() => document.removeEventListener('keydown', onKey), () => window.removeEventListener(LAYOUT_EVENT, onLayout), watchScroll(root), watchTabShown(ctx));
    ctx.subscribe((e) => { if (e.type === 'selection') ctx.redraw(); });
  },
  update(root, ctx) {
    if (mounted?.root !== root) return this.render(root, ctx);
    const sel = JSON.stringify(ctx.selection?.() || {}) + window.location.search;
    const animate = mounted.lastSel !== undefined && mounted.lastSel !== sel;
    mounted.lastSel = sel;
    if (laneFilterOn(lf) && !hasLaneParams(window.location.search)) writeLaneUrl(); // coming back to the tab: the address lost the filter
    draw(root, ctx, mounted.page, { animate });
  },
  saveState(root) {
    if (mounted?.root !== root) return null;
    return { openDrawer: mounted.page.ui.openDrawer };
  },
  restoreState(s) { restoredFolds = s; },
  dispose(root) {
    if (mounted?.root !== root) return;
    mounted.cleanup.forEach(off => off());
    mounted = null;
    hidePreview();
  },
});

// ===== strip item: For you =====

registerStripItem({
  id: 'for-you',
  render(root, ctx) {
    const state = ctx.state();
    // Same scope as every Home view (the place, else the project), so this count matches Overview's Needs you.
    // While Lanes is open it is the scope Lanes shows (a linked ?hmEpics= set included).
    const set = mounted ? (placeScope(ctx)?.set || null) : scopeIds(ctx);
    const shows = set ? scopeTest(ctx.doc(), set) : () => true;
    let n = { count: 0, decisions: 0, reviews: 0 };
    const waiting = !state?.sections?.length && !state?.loadFailed; // PRO177: no "0" before the tasks are in
    try { if (!waiting && state?.tasks) n = needsYou(ctx.doc(), shows); } catch { /* stays 0 */ }
    const btn = el('button', 'hl-strip-btn');
    btn.type = 'button';
    btn.dataset.hmKey = 'strip-for-you';
    btn.append(el('span', 'hm-strip-label', 'For you'), el('span', 'hm-strip-count hl-strip-count', waiting ? '…' : String(n.count)));
    btn.appendChild(el('span', 'hm-strip-note', waiting ? 'loading' : `${n.decisions} ${n.decisions === 1 ? 'decision' : 'decisions'} · ${n.reviews} to review`));
    btn.setAttribute('aria-label', `For you: ${n.count} in all, ${n.decisions} decision${n.decisions === 1 ? '' : 's'} and ${n.reviews} to review. Open Checks`);
    btn.addEventListener('click', () => toChecks(btn));
    root.appendChild(btn);
  },
});
