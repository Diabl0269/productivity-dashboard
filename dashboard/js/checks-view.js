// checks-view.js — PRO143 "Checks" tab: every ticket with a check only Tal can tick, as the same rows the
// Plan page's For you list uses (renderReviewList). Data: shared/open-checks.js. Decision cards do not show here.

import { openCheckTickets, checksPageCounts } from '../../shared/open-checks.js';
import { openTicket } from './ticket-id-button.js';
import { stateToDoc } from './epic-ready-ui.js';
import { createPlanCtx, preparePlan } from './run-plan-page.js';
import { renderReviewList } from './run-plan-review.js';
import { el, makeToast } from './run-plan-util.js';
import { hideFinished, setHideFinished, buildSwitch, switchGroup, finishedCount } from './hide-finished-switch.js';
import { currentLayout, LAYOUT_EVENT } from './layout-mode.js';
import { nextSelection } from './layout.js';
import { bulkButtons, installBulkKeys, renderMasterDetail, captureFocus, restoreFocus } from './checks-layout.js';
import { renderControls, applyControls, resetFilters, rowChips } from './checks-controls.js';
import { reviewTag } from './ask-tag-ui.js';

const LEAVE_MS = 200;

let getState = null;
let pending = false; // a leaving row is animating out; the render follows it
// AGE454: top bar layout = every row starts closed and the person's own open/close sticks (page.ui.openReview);
// sidebar layout = master-detail, one ticket (selectedId) at a time.
let selectedId = null;
let shownIds = []; // ids drawn by the last render, in order (the master list's old order picks the next selection)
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

/** ArrowDown / ArrowUp / Home / End move between tickets' "n/m checked" buttons, across every group (top layout). */
function installListKeys(root) {
  root.addEventListener('keydown', (e) => {
    if (currentLayout() !== 'top' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    if (!e.target.closest?.('.rp-chip-toggle, .rp-id')) return;
    const lis = [...root.querySelectorAll('li[data-ck-id]')];
    const at = lis.indexOf(e.target.closest('li'));
    if (at < 0) return;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? lis.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
    const target = lis[next]?.querySelector('.rp-chip-toggle');
    e.preventDefault();
    if (target) target.focus();
  });
}

/** Kind, effort and epic chips right after each row's id button (Checks only: the shared list stays as it is). */
function addChips(list, rows) {
  const lis = [...list.querySelectorAll(':scope > li')];
  rows.forEach((row, i) => lis[i]?.querySelector(':scope > .rp-row > .rp-id')?.after(...rowChips(row)));
}

/** Top layout: one closed-accordion list, or one section per group. Returns nothing; rows are in displayed order. */
function drawTop(root, rows, groups, previous) {
  for (const g of groups || [{ rows }]) {
    const list = renderReviewList(page, g.rows, [], []);
    markRows(list, g.rows, previous);
    addChips(list, g.rows);
    if (!groups) { root.appendChild(list); continue; }
    const sec = el('section', 'ck-group');
    sec.append(el('h3', 'ck-group-head', `${g.label} (${g.rows.length})`), list);
    root.appendChild(sec);
  }
}

function markRows(list, rows, previous) {
  const lis = [...list.querySelectorAll(':scope > li')];
  rows.forEach((row, i) => {
    const li = lis[i];
    if (!li) return;
    li.dataset.ckId = row.id;
    if (row.finished) li.classList.add('ck-finished'); // its chip comes with the row (run-plan-review.js)
    if (previous.size && !previous.has(row.id) && !reducedMotion()) {
      li.classList.add('ck-entering');
      void li.offsetHeight;
      requestAnimationFrame(() => li.classList.remove('ck-entering'));
    }
  });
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
  const rows = openCheckTickets(page.doc, { hideAllTicked: hide });
  const counts = checksPageCounts(rows);
  const headRow = el('div', 'ck-head');
  const heading = el('h2', 'ck-title', `Checks (${counts.tickets})`);
  heading.title = `${counts.open} check${counts.open === 1 ? '' : 's'} still to tick`;
  const sw = buildSwitch(hide, () => {
    setHideFinished(!hide);
    redrawChecks({ focusSwitch: true });
  });
  headRow.append(heading, switchGroup(sw, finishedCount(page.doc), hide));
  if (layout === 'top' && rows.length) headRow.appendChild(bulkButtons(() => setAllOpen(true), () => setAllOpen(false)));
  root.appendChild(headRow);
  root.appendChild(el('p', 'ck-hint', 'Tickets with a check only you can tick. Finished ones wait for the next notes run.'));
  const tagOf = r => reviewTag(page, r);
  if (rows.length) root.appendChild(renderControls(rows, rows.map(tagOf), redrawChecks));
  const shown = applyControls(rows, tagOf);
  const ids = shown.rows.map(r => r.id);
  selectedId = layout === 'side' ? nextSelection(shownIds, ids, selectedId) : selectedId;
  shownIds = ids;
  if (!rows.length) {
    let text = 'No open checks. Everything you were asked to look at is ticked.';
    if (hide) {
      const hidden = openCheckTickets(page.doc, { hideAllTicked: false }).filter(r => r.finished).length;
      if (hidden) text += ` ${hidden} finished hidden.`;
    }
    root.appendChild(el('p', 'rp-empty ck-empty', text));
  } else if (!shown.rows.length) {
    const empty = el('p', 'rp-empty ck-empty', 'No checks match this filter. ');
    const all = el('button', 'ck-show-all', 'Show all');
    all.type = 'button';
    all.addEventListener('click', () => { resetFilters(); redrawChecks({ focusKind: 'all' }); });
    empty.appendChild(all);
    root.appendChild(empty);
  } else if (layout === 'side') {
    root.appendChild(renderMasterDetail({ page, rows: shown.rows, groups: shown.groups, selectedId, onSelect: (id) => { selectedId = id; } }));
    restoreFocus(root, focus);
  } else {
    drawTop(root, shown.rows, shown.groups, previous);
  }
  if (opts.focusControl) root.querySelector(`.ck-controls [data-ck-control="${opts.focusControl}"]`)?.focus();
  if (opts.focusKind) root.querySelector(`.ck-controls [data-ck-kind="${opts.focusKind}"]`)?.focus();
  if (opts.focusSwitch) root.querySelector('.ck-switch')?.focus();
  if (opts.focusRow) root.querySelector(`li[data-ck-id="${CSS.escape(opts.focusRow)}"] .rp-chip-toggle`)?.focus();
}

/** Open all / Close all (top bar layout): every listed ticket opens or closes; focus stays on the row it was on. */
function setAllOpen(open, focusRow) {
  for (const id of shownIds) { if (open) page.ui.openReview.add(id); else page.ui.openReview.delete(id); }
  renderChecksView({ focusRow: typeof focusRow === 'string' ? focusRow : undefined });
}

/** A redraw after a tick or tasks change: rows about to disappear fade out first, then the page renders. */
function redrawChecks(opts = {}) {
  if (pending) return;
  const root = document.getElementById('checksMain');
  const state = getState?.();
  if (!root || !state?.tasks || currentLayout() === 'side') { renderChecksView(opts); return; }
  const next = new Set(openCheckTickets(stateToDoc(state), { hideAllTicked: hideFinished() }).map(r => r.id));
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
