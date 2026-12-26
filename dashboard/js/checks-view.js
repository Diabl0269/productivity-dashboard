// checks-view.js — PRO143 "Checks" tab. AGE489: everything that waits on Tal, each item tagged by type: tickets with a
// check only Tal can tick (the Plan page's For you rows, renderReviewList), plus open questions and merge asks, readings
// to confirm and design picks, answered in place with the same cards Home uses. Data: checksPageItems (shared/open-checks.js).

import { checksPageItems, checksPageCount } from '../../shared/open-checks.js';
import { pendingAnswer } from './answer-undo.js';
import { openTicket, idButton } from './ticket-id-button.js';
import { doc as storeDoc } from './ticket-store.js';
import { createPlanCtx, preparePlan } from './run-plan-page.js';
import { renderReviewList } from './run-plan-review.js';
import { renderAskCard } from './asks-strip.js';
import { renderInterpretationCard } from './interpretation-card.js';
import { el, makeToast } from './run-plan-util.js';
import { hideFinished, setHideFinished, buildSwitch, switchGroup, finishedCount } from './hide-finished-switch.js';
import { currentLayout, LAYOUT_EVENT } from './layout-mode.js';
import { nextSelection } from './layout.js';
import { bulkButtons, withOnlyOpen, renderMasterDetail, captureFocus, restoreFocus } from './checks-layout.js';
import { drawRows, toggleOf, setAllRows, installRowKeys, captureRowFocus, restoreRowFocus } from './checks-rows.js';
import { renderControls, applyControls, resetFilters, kindChips, effortChip } from './checks-controls.js';
import { reviewTag } from './ask-tag-ui.js';
import { renderFileBar, notesListWasOpen } from './run-plan-notes-bar.js';
import { switchMainTab, activeMainTab } from './state.js';
import { landOn } from './home-jump.js';
import { lookCounts } from '../../shared/check-player.js';
import { openCheckPlayer } from './checks-player.js';

const LEAVE_MS = 200;

let getState = null;
let pending = null; // the render options collected while a leaving row animates out; the render follows it
// AGE454, AGE584: top bar layout = every item starts closed and the person's own open/close sticks for the visit;
// sidebar layout = master-detail, one ticket (selectedId) at a time.
let selectedId = null; // an item key
let shownIds = []; // item keys drawn by the last render, in order (the master list's old order picks the next selection)
const openRows = new Set(); // item keys of the open rows (top bar layout)
let keysInstalled = false;
const toast = makeToast('checksToast');

const page = createPlanCtx({
  getState: () => getState?.(),
  toast,
  openTicket,
  redraw: () => redrawChecks(),
  surface: 'checks',
  keyPrefix: 'checks-',
  idPrefix: 'checks-',
});
page.ui.notesListOpen = notesListWasOpen();

let landing = null; // AGE474: the item a link named ("ask:<handle>", "interp:<handle>", "ticket:<id>"), until it is drawn

/** Open the Checks page; with `ref`, land on that item: open it, focus it and light it up. */
export function openChecksPage(ref = null) {
  landing = ref;
  if (activeMainTab === 'checks') renderChecksView(); else switchMainTab('checks');
}

/** The item a link names. One card can hold the same question of several tickets. */
function itemNamed(rows, ref) {
  const [kind, value] = ref.split(/:(.*)/s);
  if (kind === 'ask') return rows.find(r => r.type === 'ask' && r.key.slice(4).split('+').includes(value));
  if (kind === 'interp') return rows.find(r => r.key === ref);
  const mine = rows.filter(r => r.ids.includes(value));
  return mine.find(r => r.type === 'pick') || mine.find(r => r.type === 'check') || mine[0];
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function setChecksStateGetter(fn) { getState = fn; }

/** PRO245: what the rows and the head need to offer the player: how many looks each ticket has, and how to open it. */
function playOf(all) {
  const counts = lookCounts(page.doc);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const open = (scope, trigger) => {
    // The page's order (its grouping and sort), then whatever a filter hides.
    const ids = [...applyControls(all, tagOf).rows, ...all].filter(r => r.type === 'check').map(r => r.id);
    openCheckPlayer({ scope, order: [...new Set(ids)], trigger, onClosed: () => redrawChecks({ focusPlay: scope || 'all' }) });
  };
  return { count: id => counts.get(id) || 0, total, open };
}

/** A design pick with no question open: a small card pointing at its board. */
function renderPickCard(item) {
  const li = el('li', 'rp-review-item ck-pick');
  const row = el('div', 'rp-row');
  row.appendChild(idButton(item.id));
  li.appendChild(row);
  li.appendChild(el('div', 'rp-title', item.title));
  li.appendChild(el('div', 'rp-ask-details', 'Pick an option on its design board'));
  const url = item.pick.canvas?.url;
  if (url) {
    const a = el('a', 'rp-canvas-link', 'Open board ↗');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    li.appendChild(a);
  }
  return li;
}

/** A decision's card (the same one Lanes and Home draw). */
function renderItem(item) {
  let li;
  if (item.type === 'ask') li = renderAskCard(getState?.(), item.card, page.redraw, 'checks');
  else if (item.type === 'interp') li = renderInterpretationCard(getState?.(), item.card, page.redraw);
  else li = renderPickCard(item);
  if (currentLayout() === 'top') return li; // the row's line has the key and the chips (checks-rows.js)
  li.dataset.ckId = item.key;
  li.dataset.ckType = item.type;
  [...li.querySelectorAll(':scope > .rp-row > .rp-id')].pop()?.after(...kindChips(item), effortChip(item));
  return li;
}

/** Top layout: a row's card is the item's own card, always with its checks showing (the row is what opens and closes). */
const rowCard = allAskCards => (item) => {
  if (item.type !== 'check') return renderItem(item);
  return withOnlyOpen(page, item.id, () => renderReviewList(page, [item], [], [], { compactAsks: allAskCards })).firstElementChild;
};

/** A row that was not on the page before fades in (not on the first draw). */
function fadeIn(li) {
  li.classList.add('ck-entering');
  requestAnimationFrame(() => requestAnimationFrame(() => li.classList.remove('ck-entering')));
}

/** The page's items. An answered question or reading has left while its Undo window runs (AGE576). */
function pageItems(doc, hideAllTicked) {
  return checksPageItems(doc, { hideAllTicked })
    .filter(r => !(r.type === 'ask' || r.type === 'interp') || !pendingAnswer(r.key.slice(r.key.indexOf(':') + 1)));
}

const tagOf = r => (r.type === 'ask' ? r.card.tag || {} : r.type === 'interp' ? {} : reviewTag(page, { id: r.id }));

export function renderChecksView(opts = {}) {
  const root = document.getElementById('checksMain');
  if (!root) return;
  const layout = currentLayout();
  const previous = new Set(root.dataset.layout === layout ? [...root.querySelectorAll('li[data-ck-id], li[data-ck-card]')].map(li => li.dataset.ckId || li.dataset.ckCard) : []);
  const focus = layout === 'side' ? captureFocus(root) : captureRowFocus(root);
  const panel = document.getElementById('checksPanel');
  const scroll = root.dataset.layout === layout ? panel?.scrollTop || 0 : 0;
  root.textContent = '';
  root.dataset.layout = layout;
  const state = getState?.();
  if (!state?.tasks) {
    root.appendChild(el('p', 'rp-empty', 'Load tasks to see the checks.'));
    return;
  }
  if (!keysInstalled) {
    keysInstalled = true;
    installRowKeys(root, () => currentLayout() === 'top');
  }
  preparePlan(page, root, state);
  const hide = hideFinished();
  const rows = pageItems(page.doc, hide);
  const allAskCards = checksPageItems(page.doc, { hideAllTicked: hide }).filter(r => r.type === 'ask').map(r => r.card);
  const counts = checksPageCount(rows);
  const headRow = el('div', 'ck-head');
  const heading = el('h2', 'ck-title', `Checks (${counts.items})`);
  heading.title = `${counts.decisions} decision${counts.decisions === 1 ? '' : 's'} to answer, ${counts.open} check${counts.open === 1 ? '' : 's'} still to tick`;
  const sw = buildSwitch(hide, () => {
    setHideFinished(!hide);
    redrawChecks({ focusSwitch: true });
  });
  headRow.append(heading, switchGroup(sw, finishedCount(page.doc), hide));
  const play = playOf(rows);
  if (play.total) {
    const all = el('button', 'ck-play-all', `Play looks (${play.total})`);
    all.type = 'button';
    all.dataset.ckPlay = 'all';
    all.title = 'Go through the look checks one at a time';
    all.addEventListener('click', () => play.open(null, all));
    headRow.appendChild(all);
  }
  if (layout === 'top' && rows.length) headRow.appendChild(bulkButtons(() => setAllRows(root, true), () => setAllRows(root, false)));
  root.appendChild(headRow);
  root.appendChild(el('p', 'ck-hint', 'Everything that waits for you: questions, merges, readings, picks and checks only you can tick. Finished ones wait for the next notes run.'));
  const fileBar = renderFileBar(page); // the review notes not yet filed (AGE474: it was on Lanes)
  if (fileBar) root.appendChild(fileBar);
  const named = landing ? itemNamed(rows, landing) : null;
  if (landing && !named) openTicket(landing.split(/:(.*)/s)[1].split('#')[0]); // not here (any more): its ticket says why
  landing = null;
  if (named && !applyControls(rows, tagOf).rows.includes(named)) resetFilters(); // a filter hides what the link named
  if (rows.length) root.appendChild(renderControls(rows, rows.map(tagOf), redrawChecks));
  const shown = applyControls(rows, tagOf);
  const ids = shown.rows.map(r => r.key);
  if (named) { selectedId = named.key; openRows.add(named.key); }
  selectedId = layout === 'side' ? nextSelection(shownIds, ids, selectedId) : selectedId;
  shownIds = ids;
  if (!rows.length) {
    let text = 'Nothing waits on you: no question to answer, no check to tick.';
    if (hide) {
      const hidden = checksPageItems(page.doc, { hideAllTicked: false }).filter(r => r.type === 'check' && r.finished).length;
      if (hidden) text += ` ${hidden} finished hidden.`;
    }
    root.appendChild(el('p', 'rp-empty ck-empty', text));
  } else if (!shown.rows.length) {
    const empty = el('p', 'rp-empty ck-empty', 'Nothing matches this filter. ');
    const all = el('button', 'ck-show-all', 'Show all');
    all.type = 'button';
    all.addEventListener('click', () => { resetFilters(); redrawChecks({ focusKind: 'all' }); });
    empty.appendChild(all);
    root.appendChild(empty);
  } else if (layout === 'side') {
    root.appendChild(renderMasterDetail({ page, play, rows: shown.rows, sections: shown.sections, selectedId, onSelect: (id) => { selectedId = id; }, renderItem }));
    if (previous.size && !reducedMotion()) for (const c of root.querySelectorAll('.ck-card')) if (!previous.has(c.dataset.ckCard)) fadeIn(c);
    restoreFocus(root, focus);
  } else {
    drawRows(root, shown.sections, {
      open: openRows,
      play: play.total ? play : null,
      card: rowCard(allAskCards),
      added: (li, key) => { if (previous.size && !previous.has(key) && !reducedMotion()) fadeIn(li); },
    });
    restoreRowFocus(root, focus);
  }
  if (opts.focusControl) root.querySelector(`.ck-controls [data-ck-control="${opts.focusControl}"]`)?.focus();
  if (opts.focusArea) root.querySelector(`.ck-controls [data-ck-area="${opts.focusArea}"]`)?.focus();
  if (opts.focusKind) root.querySelector(`.ck-controls [data-ck-kind="${opts.focusKind}"]`)?.focus();
  if (opts.focusSwitch) root.querySelector('.ck-switch')?.focus();
  if (panel && scroll) panel.scrollTop = scroll;
  // Back from the player: its own Play button, else the head's, else the switch (nothing left to play).
  if (opts.focusPlay) (root.querySelector(`[data-ck-play="${CSS.escape(opts.focusPlay)}"]`) || root.querySelector('[data-ck-play="all"]') || root.querySelector('.ck-switch'))?.focus({ preventScroll: true });
  if (named) requestAnimationFrame(() => {
    const key = CSS.escape(named.key);
    const node = root.querySelector(layout === 'side' ? `.ck-card[data-ck-card="${key}"]` : `.ck-row[data-ck-id="${key}"]`);
    if (node) landOn(node, layout === 'top' ? toggleOf(node) : node);
  });
}

/** A redraw after a tick, a filter or a tasks change: rows about to disappear fade out first, then the page renders. */
function redrawChecks(opts = {}) {
  if (pending) { Object.assign(pending, opts); return; }
  const root = document.getElementById('checksMain');
  const state = getState?.();
  if (!root || !state?.tasks) { renderChecksView(opts); return; }
  page.doc = storeDoc(); // the tags read it
  const next = new Set(applyControls(pageItems(page.doc, hideFinished()), tagOf).rows.map(i => i.key));
  const leavers = [...root.querySelectorAll('li[data-ck-id], li[data-ck-card]')].filter(li => !next.has(li.dataset.ckId || li.dataset.ckCard));
  if (!leavers.length || reducedMotion()) { renderChecksView(opts); return; }
  pending = { ...opts };
  let timer = null;
  const finish = () => {
    if (!pending) return;
    const collected = pending;
    pending = null;
    clearTimeout(timer);
    renderChecksView(collected);
  };
  for (const li of leavers) {
    li.style.maxHeight = `${li.offsetHeight}px`;
    void li.offsetHeight;
    li.classList.add('ck-leaving');
  }
  leavers[0].addEventListener('transitionend', finish, { once: true });
  timer = setTimeout(finish, LEAVE_MS);
}

// Switching layout redraws the page in place (the choice itself is saved by layout-mode.js).
window.addEventListener(LAYOUT_EVENT, () => {
  if (document.getElementById('checksPanel')?.classList.contains('active')) renderChecksView();
});

/** AGE576: an undone answer's item is shown again where it was: selected (sidebar) or open (top bar). */
export function revealChecksItem(key) {
  selectedId = key;
  openRows.add(key); // also after a Close all: Undo is asking for the question again
}

/** Re-render when tasks change (called from renderTasks); only if the tab is showing. */
export function refreshChecksView() {
  const panel = document.getElementById('checksPanel');
  if (panel?.classList.contains('active')) redrawChecks();
}
