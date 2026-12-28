// checks-layout.js — AGE454: the two ways the Checks page is laid out (checks-view.js picks by layout).
//   top  : every item a closed one-line row (checks-rows.js), with Open all / Close all in the heading row.
//   side : master-detail. Left, compact cards in a scrolling column; right, ONE item (the selected one), drawn by the
//          same cards the Plan page and Home use (AGE489: a check ticket, question, merge, reading or pick), so a long list
//          no longer unrolls into one unreadable page. Items are keyed by item.key (a ticket id for checks).

import { renderReviewList } from './run-plan-review.js';
import { el, shortDate } from './run-plan-util.js';
import { kindChips, effortChip, epicChip, unblocksChip, waitedText, waitsChip } from './checks-controls.js';
import { rowText, playButton } from './checks-rows.js';
import { controlsOf, signature } from './checks-focus.js';

/** The heading row's Open all / Close all (after the Hide finished switch in DOM order, so the switch stays the first Tab stop). */
export function bulkButtons(onOpenAll, onCloseAll, tips = { open: 'Open every row (Shift+Right in the list)', close: 'Close every row (Shift+Left in the list)' }) {
  const box = el('div', 'ck-bulk');
  for (const [label, fn, key] of [['Open all', onOpenAll, 'open-all'], ['Close all', onCloseAll, 'close-all']]) {
    const b = el('button', 'ck-bulk-btn', label);
    b.type = 'button';
    b.dataset.ckBulk = key;
    b.title = key === 'open-all' ? tips.open : tips.close;
    b.addEventListener('click', fn);
    box.appendChild(b);
  }
  return box;
}

/** Run `draw` with only `id` open in the review list: a card's own checks always show, whatever rows are open. */
export function withOnlyOpen(page, id, draw) {
  const saved = page.ui.openReview;
  page.ui.openReview = new Set([id]);
  try { return draw(); } finally { page.ui.openReview = saved; }
}

function card(row, selected, play) {
  const li = el('li', `ck-card${selected ? ' ck-selected' : ''}${row.finished ? ' ck-finished' : ''}`);
  li.setAttribute('role', 'option');
  li.setAttribute('aria-selected', selected ? 'true' : 'false');
  li.tabIndex = selected ? 0 : -1;
  li.dataset.ckCard = row.key;
  const top = el('div', 'ck-card-top');
  top.appendChild(el('span', 'ck-card-id', row.ids.length > 1 ? `${row.ids[0]} +${row.ids.length - 1}` : row.ids[0]));
  top.append(...kindChips(row), effortChip(row));
  const date = shortDate(row.enteredAt);
  if (date) top.appendChild(el('span', 'ck-card-date', date)).title = waitedText(row);
  li.append(top, el('div', 'ck-card-title', rowText(row)));
  const chips = el('div', 'ck-card-chips');
  const waits = waitsChip(row);
  if (waits) chips.appendChild(waits);
  const unblocks = unblocksChip(row);
  if (unblocks) chips.appendChild(unblocks);
  if (row.type === 'check') {
    if (row.checks.total) chips.appendChild(el('span', 'rp-chip rp-chip-review', `${row.checks.done}/${row.checks.total} checked`));
    if (row.epicOpen) chips.appendChild(epicChip());
  }
  const button = row.type === 'check' && playButton(row.id, play);
  if (button) {
    button.tabIndex = selected ? 0 : -1;
    // Its own press: the list must not take Enter or Space for the card.
    button.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    chips.appendChild(button);
  }
  if (chips.firstChild) li.appendChild(chips);
  return li;
}

/** Remember where focus was (a card, or a control of the detail pane) so a redraw can put it back. */
export function captureFocus(root) {
  const a = document.activeElement;
  if (!a || !root.contains(a)) return null;
  const c = a.closest('.ck-card');
  if (c) return { card: c.dataset.ckCard };
  const detail = root.querySelector('.ck-detail');
  if (detail?.contains(a)) return { control: signature(detail, a) };
  return null;
}

export function restoreFocus(root, cap) {
  if (!cap) return;
  if (cap.card) root.querySelector(`.ck-card[data-ck-card="${CSS.escape(cap.card)}"]`)?.focus({ preventScroll: true });
  else {
    const detail = root.querySelector('.ck-detail');
    if (!detail || detail.contains(document.activeElement)) return; // a card focused its own text box
    (controlsOf(detail).find(c => signature(detail, c) === cap.control) || root.querySelector('.ck-card.ck-selected'))?.focus({ preventScroll: true });
  }
}

/** An area's or group's heading in the card list: not focusable, not an option. */
function listHeader(className, { label, rows }) {
  const li = el('li', className, `${label} (${rows.length})`);
  li.setAttribute('role', 'presentation');
  return li;
}

/**
 * The master-detail block. `rows` are in displayed order; `sections` (checks-controls.js applyControls) put headers between the cards.
 * `selectedId` is already valid (checks-view.js picks it with layout.js nextSelection);
 * `onSelect(id)` lets the page remember a new choice.
 */
export function renderMasterDetail({ page, play, rows, sections, selectedId, onSelect, renderItem }) {
  const wrap = el('div', 'ck-split');
  const list = el('ul', 'ck-cards');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Things waiting for you');
  const detail = el('section', 'ck-detail');
  detail.setAttribute('aria-label', 'The selected item');
  let current = selectedId;

  const paintDetail = () => {
    detail.textContent = '';
    const row = rows.find(r => r.key === current);
    if (!row) return;
    if (row.type !== 'check') {
      const ol = el('ol', 'rp-review-list');
      ol.appendChild(renderItem(row));
      detail.appendChild(ol);
      return;
    }
    const ol = withOnlyOpen(page, row.id, () => renderReviewList(page, [row], [], []));
    const li = ol.querySelector(':scope > li');
    if (li) {
      li.dataset.ckId = row.key;
      if (row.finished) li.classList.add('ck-finished');
    }
    detail.appendChild(ol);
  };
  const cardOf = id => list.querySelector(`.ck-card[data-ck-card="${CSS.escape(id)}"]`);
  const select = (id, focus) => {
    if (id === current) { if (focus) cardOf(id)?.focus(); return; }
    current = id;
    onSelect(id);
    for (const c of list.children) {
      if (!c.dataset.ckCard) continue; // a group heading
      const on = c.dataset.ckCard === id;
      c.classList.toggle('ck-selected', on);
      c.setAttribute('aria-selected', on ? 'true' : 'false');
      c.tabIndex = on ? 0 : -1;
      const b = c.querySelector('.ck-play');
      if (b) b.tabIndex = on ? 0 : -1;
    }
    paintDetail();
    detail.firstElementChild?.classList.add('ck-detail-in');
    const c = cardOf(id);
    if (focus) c?.focus(); else c?.scrollIntoView?.({ block: 'nearest' });
  };

  const addCard = (row) => {
    const c = card(row, row.key === current, play);
    c.addEventListener('click', () => select(row.key, true));
    list.appendChild(c);
  };
  for (const s of sections) {
    if (s.label) list.appendChild(listHeader('ck-card-area', s));
    if (!s.groups) s.rows.forEach(addCard);
    else for (const g of s.groups) { list.appendChild(listHeader('ck-card-group', g)); g.rows.forEach(addCard); }
  }
  list.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const ids = rows.map(r => r.key);
    const at = ids.indexOf(current);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : Math.max(0, Math.min(ids.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      select(ids[next], true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      controlsOf(detail)[0]?.focus();
    }
  });
  detail.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    cardOf(current)?.focus();
  });
  paintDetail();
  wrap.append(list, detail);
  return wrap;
}
