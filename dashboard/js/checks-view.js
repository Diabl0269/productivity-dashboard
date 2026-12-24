// checks-view.js — PRO143 "Checks" tab. AGE489: everything that waits on Tal, each item tagged by type: tickets with a
// check only Tal can tick (the Plan page's For you rows, renderReviewList), plus open questions and merge asks, readings
// to confirm and design picks, answered in place with the same cards Home uses. Data: checksPageItems (shared/open-checks.js).

import { checksPageItems, checksPageCount } from '../../shared/open-checks.js';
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
import { bulkButtons, installBulkKeys, renderMasterDetail, captureFocus, restoreFocus } from './checks-layout.js';
import { renderControls, applyControls, resetFilters, rowChips, kindChips, effortChip } from './checks-controls.js';
import { reviewTag } from './ask-tag-ui.js';

const LEAVE_MS = 200;

let getState = null;
let pending = false; // a leaving row is animating out; the render follows it
// AGE454: top bar layout = every row starts closed and the person's own open/close sticks (page.ui.openReview);
// sidebar layout = master-detail, one ticket (selectedId) at a time.
let selectedId = null; // an item key
let shownIds = []; // item keys drawn by the last render, in order (the master list's old order picks the next selection)
let openIds = []; // ids of the check items drawn (Open all / Close all)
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

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function setChecksStateGetter(fn) { getState = fn; }

/** The control a row's arrow keys land on: a check row's "n/m checked" button, else a decision row's id button. */
const focusTarget = li => li?.querySelector('.rp-chip-toggle') || li?.querySelector('.rp-id');

/** ArrowDown / ArrowUp / Home / End move between items' "n/m checked" (or id) buttons, across every group (top layout). */
function installListKeys(root) {
  root.addEventListener('keydown', (e) => {
    if (currentLayout() !== 'top' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    if (!e.target.closest?.('.rp-chip-toggle, .rp-id')) return;
    const lis = [...root.querySelectorAll('li[data-ck-id]')];
    const at = lis.indexOf(e.target.closest('li'));
    if (at < 0) return;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? lis.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
    const target = focusTarget(lis[next]);
    e.preventDefault();
    if (target) target.focus();
  });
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

/** One list entry for any item type (same card as Lanes / Home), tagged with its key and type. */
function renderItem(item, allAskCards) {
  let li;
  if (item.type === 'check') li = renderReviewList(page, [item], [], [], { compactAsks: allAskCards }).firstElementChild;
  else if (item.type === 'ask') li = renderAskCard(getState?.(), item.card, page.redraw, 'checks');
  else if (item.type === 'interp') li = renderInterpretationCard(getState?.(), item.card, page.redraw);
  else li = renderPickCard(item);
  li.dataset.ckId = item.key;
  li.dataset.ckType = item.type;
  const idBtn = [...li.querySelectorAll(':scope > .rp-row > .rp-id')].pop();
  if (item.type === 'check') {
    if (item.finished) li.classList.add('ck-finished'); // its chip comes with the row (run-plan-review.js)
    idBtn?.after(...rowChips(item));
  } else {
    idBtn?.after(...kindChips(item), effortChip(item));
  }
  return li;
}

/** Top layout: closed-accordion lists under the area and group headings. Rows are in displayed order (no re-sort). */
function drawTop(root, sections, previous, allAskCards) {
  const drawList = (parent, rows, label, headTag) => {
    const list = el('ol', 'rp-review-list');
    for (const item of rows) {
      const li = renderItem(item, allAskCards);
      list.appendChild(li);
      if (previous.size && !previous.has(item.key) && !reducedMotion()) {
        li.classList.add('ck-entering');
        void li.offsetHeight;
        requestAnimationFrame(() => li.classList.remove('ck-entering'));
      }
    }
    if (!label) { parent.appendChild(list); return; }
    const sec = el('section', 'ck-group');
    sec.append(el(headTag, 'ck-group-head', `${label} (${rows.length})`), list);
    parent.appendChild(sec);
  };
  for (const s of sections) {
    let parent = root;
    if (s.label) {
      parent = el('section', 'ck-area');
      parent.appendChild(el('h3', 'ck-area-head', `${s.label} (${s.rows.length})`));
      root.appendChild(parent);
    }
    // Group headings sit one level below the area heading they are in.
    if (!s.groups) drawList(parent, s.rows);
    else for (const g of s.groups) drawList(parent, g.rows, g.label, s.label ? 'h4' : 'h3');
  }
}

export function renderChecksView(opts = {}) {
  const root = document.getElementById('checksMain');
  if (!root) return;
  const layout = currentLayout();
  const previous = new Set([...root.querySelectorAll('li[data-ck-id]')].map(li => li.dataset.ckId));
  const focus = layout === 'side' ? captureFocus(root) : null;
  root.textContent = '';
  root.dataset.layout = layout;
  const state = getState?.();
  if (!state?.tasks) {
    root.appendChild(el('p', 'rp-empty', 'Load tasks to see the checks.'));
    return;
  }
  if (!keysInstalled) {
    keysInstalled = true;
    installBulkKeys(root, currentLayout, ids => setAllOpen(true, ids), ids => setAllOpen(false, ids));
    installListKeys(root);
  }
  preparePlan(page, root, state);
  const hide = hideFinished();
  const rows = checksPageItems(page.doc, { hideAllTicked: hide });
  const allAskCards = rows.filter(r => r.type === 'ask').map(r => r.card);
  const counts = checksPageCount(rows);
  const headRow = el('div', 'ck-head');
  const heading = el('h2', 'ck-title', `Checks (${counts.items})`);
  heading.title = `${counts.decisions} decision${counts.decisions === 1 ? '' : 's'} to answer, ${counts.open} check${counts.open === 1 ? '' : 's'} still to tick`;
  const sw = buildSwitch(hide, () => {
    setHideFinished(!hide);
    redrawChecks({ focusSwitch: true });
  });
  headRow.append(heading, switchGroup(sw, finishedCount(page.doc), hide));
  if (layout === 'top' && rows.length) headRow.appendChild(bulkButtons(() => setAllOpen(true), () => setAllOpen(false)));
  root.appendChild(headRow);
  root.appendChild(el('p', 'ck-hint', 'Everything that waits for you: questions, merges, readings, picks and checks only you can tick. Finished ones wait for the next notes run.'));
  const tagOf = r => (r.type === 'ask' ? r.card.tag || {} : r.type === 'interp' ? {} : r.type === 'pick' ? reviewTag(page, { id: r.id }) : reviewTag(page, r));
  if (rows.length) root.appendChild(renderControls(rows, rows.map(tagOf), redrawChecks));
  const shown = applyControls(rows, tagOf);
  const ids = shown.rows.map(r => r.key);
  selectedId = layout === 'side' ? nextSelection(shownIds, ids, selectedId) : selectedId;
  shownIds = ids;
  openIds = shown.rows.filter(r => r.type === 'check').map(r => r.id);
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
    root.appendChild(renderMasterDetail({ page, rows: shown.rows, sections: shown.sections, selectedId, onSelect: (id) => { selectedId = id; }, renderItem: it => renderItem(it, allAskCards) }));
    restoreFocus(root, focus);
  } else {
    drawTop(root, shown.sections, previous, allAskCards);
  }
  if (opts.focusControl) root.querySelector(`.ck-controls [data-ck-control="${opts.focusControl}"]`)?.focus();
  if (opts.focusArea) root.querySelector(`.ck-controls [data-ck-area="${opts.focusArea}"]`)?.focus();
  if (opts.focusKind) root.querySelector(`.ck-controls [data-ck-kind="${opts.focusKind}"]`)?.focus();
  if (opts.focusSwitch) root.querySelector('.ck-switch')?.focus();
  if (opts.focusRow) focusTarget(root.querySelector(`li[data-ck-id="${CSS.escape(opts.focusRow)}"]`))?.focus();
}

/** Open all / Close all (top bar layout): every listed ticket opens or closes; focus stays on the row it was on. */
function setAllOpen(open, focusRow) {
  for (const id of openIds) { if (open) page.ui.openReview.add(id); else page.ui.openReview.delete(id); }
  renderChecksView({ focusRow: typeof focusRow === 'string' ? focusRow : undefined });
}

/** A redraw after a tick or tasks change: rows about to disappear fade out first, then the page renders. */
function redrawChecks(opts = {}) {
  if (pending) return;
  const root = document.getElementById('checksMain');
  const state = getState?.();
  if (!root || !state?.tasks || currentLayout() === 'side') { renderChecksView(opts); return; }
  const next = new Set(checksPageItems(storeDoc(), { hideAllTicked: hideFinished() }).map(i => i.key));
  const leavers = [...root.querySelectorAll('li[data-ck-id]')].filter(li => !next.has(li.dataset.ckId));
  if (!leavers.length || reducedMotion()) { renderChecksView(opts); return; }
  pending = true;
  let timer = null;
  const finish = () => {
    if (!pending) return;
    pending = false;
    clearTimeout(timer);
    renderChecksView(opts);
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

/** Re-render when tasks change (called from renderTasks); only if the tab is showing. */
export function refreshChecksView() {
  const panel = document.getElementById('checksPanel');
  if (panel?.classList.contains('active')) redrawChecks();
}
