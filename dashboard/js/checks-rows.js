// checks-rows.js — AGE584: the top bar layout of the Checks page. Every item, a question or a pick included, is one
// closed line (chevron, id, what is needed, kind, time, date, n/m checked) that opens in place into the item's own card.
// The card is only built while its row is open, and a toggle never redraws the page, so nothing jumps and focus stays.
// Which rows are open is a Set of item keys the page owns (checks-view.js); this file draws and animates them.

import { idButton } from './ticket-id-button.js';
import { el, shortDate } from './run-plan-util.js';
import { kindChips, effortChip, epicChip, unblocksChip, waitedText } from './checks-controls.js';
import { isTextField, controlsOf, signature } from './checks-focus.js';

const FOLD_MS = 280; // a little over .rp-fold's own .25s, for when transitionend never comes

const items = new WeakMap(); // row li -> its item
let drawCard = null; // (item) -> the item's card, as Lanes and Home draw it
let openKeys = new Set();
let playing = null; // PRO245: { count(id), open(id, button) } while any look is left

const headOf = li => li.querySelector(':scope > .ck-row-head');
const foldOf = li => li.querySelector(':scope > .rp-fold');
const innerOf = li => foldOf(li).firstElementChild;
export const toggleOf = li => li?.querySelector(':scope > .ck-row-head > .ck-row-toggle') || null;
const rowsIn = root => [...root.querySelectorAll('.ck-row')];
const rowAt = node => node?.closest?.('.ck-row') || null;

/** PRO245: "Play n looks of <ticket>", or null when the ticket has none left. */
export function playButton(id, play) {
  const n = play.count(id);
  if (!n) return null;
  const b = el('button', 'ck-play', `▶ ${n}`);
  b.type = 'button';
  b.dataset.ckPlay = id;
  b.title = `Play ${n} look${n === 1 ? '' : 's'} of ${id}`;
  b.setAttribute('aria-label', b.title);
  b.addEventListener('click', (e) => { e.stopPropagation(); play.open(id, b); });
  return b;
}

/** What the line says: the question itself for a question, else the ticket's title. */
export const rowText = item => (item.type === 'ask' && item.card?.text ? String(item.card.text) : item.title || '');

function fillCard(li) {
  const inner = innerOf(li);
  if (inner.firstChild) return;
  const list = el('ol', 'rp-review-list ck-row-card');
  list.appendChild(drawCard(items.get(li)));
  inner.appendChild(list);
}

function markOpen(li, open) {
  li.classList.toggle('ck-open', open);
  foldOf(li).classList.toggle('rp-fold-open', open);
  const t = toggleOf(li);
  t.setAttribute('aria-expanded', open ? 'true' : 'false');
  t.title = open ? 'Close (Left)' : 'Open (Right)';
}

/** Open or close rows in place, together: the cards are built first, then every fold moves in the same frame. */
function setOpen(lis, open) {
  const moving = lis.filter(li => li.classList.contains('ck-open') !== open);
  for (const li of moving) {
    const { key } = items.get(li);
    if (open) { openKeys.add(key); fillCard(li); } else openKeys.delete(key);
  }
  if (!moving.length) return;
  void moving[0].offsetHeight; // the folds start from closed
  for (const li of moving) {
    markOpen(li, open);
    if (!open) setTimeout(() => { if (!li.classList.contains('ck-open')) innerOf(li).textContent = ''; }, FOLD_MS);
  }
}

/** Open all / Close all. Close all also forgets rows a filter hides. */
export function setAllRows(root, open) {
  setOpen(rowsIn(root), open);
  if (!open) openKeys.clear();
}

function renderRow(item) {
  const open = openKeys.has(item.key);
  const li = el('li', `ck-row${item.finished ? ' ck-finished' : ''}${item.ids.length > 1 ? ' ck-row-many' : ''}`);
  li.dataset.ckId = item.key;
  li.dataset.ckType = item.type;
  items.set(li, item);
  const text = rowText(item);
  const head = el('div', 'ck-row-head');
  const toggle = el('button', 'ck-row-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', `${item.ids.join(', ')}: ${text}`);
  toggle.appendChild(el('span', 'ck-chevron', '▸')).setAttribute('aria-hidden', 'true');
  const ids = el('span', 'ck-row-ids');
  ids.appendChild(idButton(item.id));
  if (item.ids.length > 1) ids.appendChild(el('span', 'ck-row-more', `+${item.ids.length - 1}`)).title = item.ids.join(', ');
  const title = el('span', 'ck-row-title', text);
  title.title = text;
  const chips = el('span', 'ck-row-chips');
  if (item.waits) chips.appendChild(el('span', 'rp-chip rp-chip-later ck-finished-chip', item.waits));
  if (item.epicOpen) chips.appendChild(epicChip());
  const unblocks = unblocksChip(item);
  if (unblocks) chips.appendChild(unblocks);
  chips.append(...kindChips(item).reverse()); // the kind sits in its own column, a Short chip before it
  const date = el('span', 'ck-row-date', shortDate(item.enteredAt));
  date.title = waitedText(item);
  const count = el('span', 'ck-row-count', item.type === 'check' && item.checks?.total ? `${item.checks.done}/${item.checks.total}` : '');
  if (count.textContent) count.title = `${item.checks.done} of ${item.checks.total} checked`;
  head.append(toggle, ids, title, chips, effortChip(item), date, count);
  if (playing) {
    const slot = el('span', 'ck-row-play'); // every row keeps the column, so the lines stay aligned
    if (item.type === 'check') slot.appendChild(playButton(item.id, playing) || document.createTextNode(''));
    head.appendChild(slot);
  }
  head.addEventListener('click', (e) => {
    if (e.target.closest('a, button:not(.ck-row-toggle)') || String(getSelection?.() || '')) return;
    setOpen([li], !li.classList.contains('ck-open'));
    toggle.focus({ preventScroll: true });
  });
  const fold = el('div', 'rp-fold');
  fold.id = `ck-row-${item.key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  toggle.setAttribute('aria-controls', fold.id);
  fold.appendChild(el('div', 'rp-fold-inner'));
  li.append(head, fold);
  if (open) fillCard(li);
  markOpen(li, open);
  return li;
}

/**
 * Draw the rows under their area and group headings, in the given order. `open` is the page's Set of open item keys,
 * `card(item)` draws an item's card, `added(li, key)` lets the page fade in a row that was not there before.
 */
export function drawRows(root, sections, { open, card, added, play }) {
  openKeys = open;
  playing = play;
  drawCard = card;
  const drawList = (parent, rows, label, headTag) => {
    const list = el('ol', 'ck-rows');
    for (const item of rows) {
      const li = renderRow(item);
      list.appendChild(li);
      added?.(li, item.key);
    }
    if (!label) { parent.appendChild(list); return; }
    const sec = el('section', 'ck-group');
    sec.append(el(headTag, 'ck-group-head', `${label} (${rows.length})`), list);
    parent.appendChild(sec);
  };
  for (const s of sections) {
    const parent = el('section', 'ck-area');
    parent.appendChild(el('h3', 'ck-area-head', `${s.label} (${s.rows.length})`));
    root.appendChild(parent);
    if (!s.groups) drawList(parent, s.rows);
    else for (const g of s.groups) drawList(parent, g.rows, g.label, 'h4');
  }
}

/** Go into an open row's card: its first control (the row's own id button is in the line already). */
function enterRow(li) {
  setOpen([li], true);
  controlsOf(innerOf(li))[0]?.focus();
}

/**
 * The list's keys (top bar layout only). On a row: Up, Down, Home, End move; Right opens, Left closes; Shift+Right and
 * Shift+Left do it to all; Enter goes into the card. Inside a card Esc comes back to its row.
 */
export function installRowKeys(root, isActive) {
  root.addEventListener('keydown', (e) => {
    if (!isActive() || e.altKey || e.ctrlKey || e.metaKey) return;
    const li = rowAt(e.target);
    if (!li) return;
    const inHead = headOf(li).contains(e.target);
    if (e.key === 'Escape' && !inHead && !e.shiftKey && !e.defaultPrevented) {
      e.preventDefault();
      toggleOf(li).focus();
      return;
    }
    if (isTextField(e.target) || e.target.closest('audio, video')) return;
    if (e.shiftKey) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      if (!inHead) toggleOf(li).focus();
      setAllRows(root, e.key === 'ArrowRight');
      toggleOf(li).scrollIntoView({ block: 'nearest' });
      return;
    }
    if (!inHead) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setOpen([li], e.key === 'ArrowRight');
    } else if (e.key === 'Enter' && e.target === toggleOf(li)) {
      e.preventDefault();
      enterRow(li);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const all = rowsIn(root);
      const at = all.indexOf(li);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
      toggleOf(all[next])?.focus();
    }
  });
}

/** Where focus is, so a redraw can put it back: the row (and its place in the list) and the control inside it. */
export function captureRowFocus(root) {
  const a = document.activeElement;
  const li = root.contains(a) ? rowAt(a) : null;
  if (!li) return null;
  return { key: li.dataset.ckId, at: rowsIn(root).indexOf(li), control: signature(li, a), caret: isTextField(a) && a.selectionStart != null ? [a.selectionStart, a.selectionEnd] : null };
}

/** Same control again; the row's own button when that control is gone; the row now in its place when the row left. */
export function restoreRowFocus(root, cap) {
  const at = document.activeElement;
  if (!cap || (at && at !== document.body && root.contains(at))) return; // a card focused its own text box
  const all = rowsIn(root);
  const li = all.find(r => r.dataset.ckId === cap.key);
  if (!li) { toggleOf(all[Math.min(cap.at, all.length - 1)])?.focus({ preventScroll: true }); return; }
  const same = controlsOf(li).find(c => signature(li, c) === cap.control);
  (same || toggleOf(li)).focus({ preventScroll: true });
  if (same && cap.caret) try { same.setSelectionRange(...cap.caret); } catch { /* not a text control any more */ }
}
