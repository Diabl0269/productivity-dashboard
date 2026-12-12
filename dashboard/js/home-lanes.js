// home-lanes.js — Home's Lanes view (PRO118): everything the Plan tab does, in Home's centre zone, narrowed
// to the selected place. Same pipeline (toDoc -> computeRunPlan, in run-plan-page.js preparePlan) and the
// same renderers as the Plan tab (run-plan-review / -notes-bar / -lanes), with this view's own ctx, so
// open cards, folds and pending focus never leak between the two pages. Also the strip's "For you" item.
//
// The place filter comes from ONE function, placeScope(): `?hmEpics=ID1,ID2` in the address forces a
// set (a link or test hook; kept for the session until Clear, even when a tab switch drops it from the
// address); else ./home-where.js selectedEpicIds(ctx), the selected place; else the Home project's tickets.
//
// PRO148: the page is easy to manage. Each section folds from its heading (the shared fold arrow of Home > How it runs;
// what is folded is remembered in localStorage). A filter row under the section nav (text, State chips, Lane, Model;
// shared/lanes-filter.js, kept in the address as lq, lstate, llane, lmodel) narrows every section at the DATA level: the
// filter picks ticket ids from the Home Tickets rows (one state per ticket, so the chips mean what they mean there) and
// shared/plan-scope.js drops everything else from the plan, the decision cards and the Auto queue before the Plan
// renderers draw it, so no renderer needed a hook and no rendered item is hidden by DOM. A redraw (new tasks data, a
// tick, a filter, a closed ticket window) keeps the centre zone's scroll offset and the focused control.

import { registerHomeView, registerStripItem, setView } from './home-state.js';
import { scopePlan, scopeForYou, scopeLine, scopeTest, scopeNotes, epicsFromSearch, combineTests } from '../../shared/plan-scope.js';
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
import { landOn } from './home-jump.js';
import { holdForData, lanesDataReady } from './loading.js';
import { selectedTag, setSelectedTag } from './ask-tag-ui.js';
import { selectedEpicIds, projectScopeOf, scopeIds, selectedPlaceName } from './home-where.js';
import { fillEpicEstimates } from './ticket-cost-ui.js';
import { renderNextStartLine } from './next-start-line.js';
import { createPlanCtx, preparePlan, renderPlanAutoQueue, renderPlanReady, restoreAutoFocus } from './run-plan-page.js';
import { renderReview } from './run-plan-review.js';
import { renderRules, renderLegend, renderTotals, renderTracks, renderDoneNote } from './run-plan-lanes.js';
import { installHover, hidePreview } from './run-plan-hover.js';
import { el, makeToast } from './run-plan-util.js';

const SECTIONS = [['foryou', 'For you'], ['ready', 'Ready'], ['auto', 'Auto queue'], ['lanes', 'Lanes']];
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const FOLD_KEY = 'ch.home.lanes.folds';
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
    try { raw = localStorage.getItem(FOLD_KEY); } catch { /* storage blocked: all open */ }
    foldMap = parseFoldMap(raw, SECTIONS.map(([id]) => id));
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

/** The one call both For you counts (the Lanes nav and the strip) make: same rule, same arguments (PRO134). */
function forYouNeeds(doc, shows) {
  return needsYou(doc, shows);
}

// ===== the view =====

let mounted = null; // { root, ctx, page, cleanup: [] } of the mounted Lanes view
let pendingSection = null; // a section to scroll to after the next draw (from the strip)
let pendingItem = null; // PRO147: "ask:<handle>" | "interp:<handle>" | "ticket:<id>" to land on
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

// A card heading names a section.
const HEADS = { 'for-you': 'foryou', ready: 'ready', 'auto-queue': 'auto', running: 'lanes' };

function findItem(root, kind, value) {
  const v = CSS.escape(value);
  if (kind === 'ask') return root.querySelector(`li[data-ask="${v}"]`);
  if (kind === 'interp') return root.querySelector(`li[data-interpretation="${v}"]`);
  const button = [...root.querySelectorAll(`[data-ticket="${v}"]`)].find(n => n.offsetParent !== null);
  return root.querySelector(`li[data-review="${v}"]`) || button?.closest('li, article') || button;
}

/** Land on the pending item once the view has drawn; an item this page does not show opens as a ticket. */
function landPending() {
  if (!pendingItem || !mounted?.root.querySelector('[data-hl-sec]')) return;
  const [kind, value] = pendingItem.split(/:(.*)/s);
  pendingItem = null;
  const { root, ctx, page } = mounted;
  const card = () => (kind === 'ticket' ? root.querySelector(`li[data-review="${CSS.escape(value)}"]`) : findItem(root, kind, value));
  // PRO159: a card the For you tag chips hide is still what the link named: clear the filter.
  const tag = selectedTag();
  if (tag && !card()) {
    setSelectedTag('');
    ctx.redraw();
    if (!card()) { setSelectedTag(tag); ctx.redraw(); }
  }
  const review = kind === 'ticket' && card();
  if (review && !review.classList.contains('rp-open') && review.querySelector('.rp-chip-toggle')) {
    page.ui.openReview.add(value); // its checks, ready to tick
    ctx.redraw();
  }
  const node = findItem(root, kind, value);
  if (node) { node.closest('[data-hl-sec]')?._hlFold?.setOpen(true); landOn(node); }
  else ctx.openTicket(value.split('#')[0]);
}

document.addEventListener('hm:open', (e) => {
  const { view, focus } = e.detail || {};
  if (view !== 'lanes' || !focus) return;
  if (HEADS[focus]) pendingSection = HEADS[focus];
  else pendingItem = focus;
  requestAnimationFrame(() => {
    if (pendingSection && mounted?.root.querySelector('[data-hl-sec]')) { scrollToSection(mounted.root, pendingSection); pendingSection = null; }
    landPending();
  });
});

function markNav(root, id) {
  root.querySelectorAll('.hl-nav-btn').forEach(b => b.setAttribute('aria-current', b.dataset.sec === id ? 'true' : 'false'));
}

/** Sticky section nav: one Tab stop, arrows move between buttons, Enter/click scrolls to the section. */
function renderNav(root, counts, allBtn) {
  const nav = el('nav', 'hl-nav');
  nav.setAttribute('aria-label', 'Sections of the Lanes view');
  const row = el('div', 'hl-nav-row'); // on a phone only this row stays sticky (home-lanes.css); the filter row scrolls
  nav.appendChild(row);
  const buttons = SECTIONS.map(([id, label], i) => {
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
  row.appendChild(allBtn);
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
function foldSection(sec, id, label, count, folds, onFold) {
  const title = el('h2', 'hl-sec-title');
  title.append(el('span', null, label), el('span', 'hl-sec-count', String(count)));
  let handle = null;
  handle = makeFoldable(sec, {
    label, set: folds, key: `lanes-${id}`, titleEl: title, open: foldsOpen()[id],
    onToggle: () => { if (handle) rememberFold(id, handle.isOpen()); onFold(); },
  });
  sec._hlFold = handle;
  sec.querySelector(':scope > .hr-fold-row')?.classList.add('hl-sec-head');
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
  const { plan: whole, asks: allAsks, interps: allInterps } = preparePlan(page, wrap, state);
  const scope = placeScope(ctx);
  const set = scope?.set || null;
  page.notesShown = set ? pending => scopeNotes(pending, page.doc, set) : null;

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
  const { asks, interps } = scopeForYou(page.doc, set, allAsks, allInterps, only);
  const review = plan.review || [];
  const shows = set || only ? combineTests(page.doc, set, only) : undefined;
  const filtering = laneFilterOn(lf);
  const forYouCount = forYouNeeds(page.doc, shows).count; // the one Needs you rule (PRO130), same call as the strip (PRO134)
  const autoCount = (whole.readiness || []).filter(r => r.auto && (!shows || shows(r.id))).length;
  const readyCount = (plan.readiness || []).filter(r => r.ready).length;

  const folds = createFoldSet();
  const allBtn = el('button', 'hr-btn hr-fold-all', 'Collapse all');
  allBtn.type = 'button';
  allBtn.dataset.hmKey = 'hl-fold-all';
  const syncAll = () => { allBtn.textContent = folds.allLabel(); };
  allBtn.addEventListener('click', () => { folds.toggleAll(); syncAll(); });

  const nav = renderNav(wrap, { foryou: forYouCount, ready: readyCount, auto: autoCount, lanes: plan.lanes.length }, allBtn);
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

  const forYou = section('foryou', 'For you');
  forYou.appendChild(renderReview(page, review, plan.openChecks || [], asks, interps));
  wrap.appendChild(forYou);

  const ready = section('ready', 'Ready');
  ready.appendChild(renderPlanReady(page, plan.readiness || []));
  wrap.appendChild(ready);

  const auto = section('auto', 'Auto queue');
  auto.appendChild(nextStartLine(`${ctx.allProjects?.() ? '*' : ctx.project?.() || ''}|${scope?.place || ''}`, shows));
  auto.appendChild(renderPlanAutoQueue(page, whole.readiness || [], shows));
  wrap.appendChild(auto);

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
  foldSection(forYou, 'foryou', 'For you', forYouCount, folds, syncAll);
  foldSection(ready, 'ready', 'Ready', readyCount, folds, syncAll);
  foldSection(auto, 'auto', 'Auto queue', autoCount, folds, syncAll);
  foldSection(lanes, 'lanes', 'Lanes', plan.lanes.length, folds, syncAll);
  syncAll();
  fillEpicEstimates(wrap);
  restoreAutoFocus(page, wrap);
  if (scroller) scroller.scrollTop = keepTop;
  const stuck = nav.querySelector('.hl-nav-row');
  const setNavHeight = () => wrap.style.setProperty('--hl-nav-h', `${nav.offsetHeight || stuck.offsetHeight}px`); // nav is display: contents on a phone
  setNavHeight();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(setNavHeight).observe(nav);
  if (pendingSection) {
    const id = pendingSection;
    pendingSection = null;
    requestAnimationFrame(() => scrollToSection(wrap, id));
  }
  if (pendingItem) requestAnimationFrame(landPending); // tasks that loaded after the link was followed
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
      let current = SECTIONS[0][0];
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
    });
    if (restoredFolds) {
      page.ui.openReview = new Set(restoredFolds.openReview || []);
      page.ui.openDrawer = restoredFolds.openDrawer || null;
      page.ui.notesListOpen = !!restoredFolds.notesListOpen;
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
    mounted.cleanup.push(() => document.removeEventListener('keydown', onKey), watchScroll(root), watchTabShown(ctx));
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
    const { openReview, openDrawer, notesListOpen } = mounted.page.ui;
    return { openReview: [...openReview], openDrawer, notesListOpen };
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
    // While Lanes is open it is the scope Lanes shows (a linked ?hmEpics= set included), so the strip equals the page's For you (PRO134).
    const set = mounted ? (placeScope(ctx)?.set || null) : scopeIds(ctx);
    const shows = set ? scopeTest(ctx.doc(), set) : () => true;
    let n = { count: 0, decisions: 0, reviews: 0 };
    const waiting = !state?.sections?.length && !state?.loadFailed; // PRO177: no "0" before the tasks are in
    try { if (!waiting && state?.tasks) n = forYouNeeds(ctx.doc(), shows); } catch { /* stays 0 */ }
    const btn = el('button', 'hl-strip-btn');
    btn.type = 'button';
    btn.dataset.hmKey = 'strip-for-you';
    btn.append(el('span', 'hm-strip-label', 'For you'), el('span', 'hm-strip-count hl-strip-count', waiting ? '…' : String(n.count)));
    btn.appendChild(el('span', 'hm-strip-note', waiting ? 'loading' : `${n.decisions} ${n.decisions === 1 ? 'decision' : 'decisions'} · ${n.reviews} to review`));
    btn.setAttribute('aria-label', `For you: ${n.count} in all, ${n.decisions} decision${n.decisions === 1 ? '' : 's'} and ${n.reviews} to review. Open the Lanes view at For you`);
    btn.addEventListener('click', () => {
      if (mounted) { scrollToSection(mounted.root.querySelector('.hl') || mounted.root, 'foryou'); return; }
      pendingSection = 'foryou';
      setView('lanes');
    });
    root.appendChild(btn);
  },
});
