// answer-surfaces.js — AGE576: what the page does around a held answer (answer-undo.js). The card leaves every surface
// with a fade (Lanes, Checks, the ticket window), Undo brings it back, and keyboard focus goes to the next card or row
// when it leaves and to the card again when it returns, never to <body>. The message itself is answer-toasts.js.

import { onPendingChange } from './answer-undo.js';

const LEAVE_MS = 180;
const ROOTS = '#tdBody, #checksMain, #homePanel';
const CONTROLS = 'button, a[href], input[type="checkbox"], [tabindex="0"]';
const KEYED = ['data-ask', 'data-interpretation', 'data-ck-id', 'data-ck-card', 'data-review'];
const WAIT_MS = 40;
const TRIES = 40;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const cardSelector = handle => ['data-ask', 'data-interpretation'].map(a => `[${a}="${CSS.escape(handle)}"]`).join(', ');
const lost = root => {
  const a = document.activeElement;
  return !a || a === document.body || !a.isConnected || (root && a !== root && a.contains(root)) || !!a.closest?.('.answer-toasts');
};

let lastFocus = null; // the last focus outside the messages
const held = new Map(); // handle -> { root, grid }: the surface, and whether it was a check list, the person answered in
const ownItem = new Set(); // handles whose own Checks row or detail was showing: Undo shows that item again
let acted = 0; // counts the person's own key presses and clicks, so a late focus move never fights them

const visible = n => !n.disabled && n.getClientRects().length > 0 && !n.closest('.rp-fold:not(.rp-fold-open), [inert]');
const controlsIn = root => [...root.querySelectorAll(CONTROLS)].filter(visible);

/** Names a control across a redraw: the nearest keyed item around it, its tag and its words. */
function signature(node) {
  const keyed = node.closest(KEYED.map(a => `[${a}]`).join(', '));
  const key = keyed ? KEYED.map(a => keyed.getAttribute(a)).find(Boolean) : '';
  return `${key}|${node.tagName}|${node.getAttribute('aria-label') || node.textContent.trim().slice(0, 60)}`;
}

function focusNode(node) {
  if (!node) return false;
  node.focus({ preventScroll: true });
  node.scrollIntoView?.({ block: 'nearest' });
  return document.activeElement === node;
}

/** The root itself, focusable, as the last resort. */
function focusRoot(root) {
  if (!root?.isConnected || !root.getClientRects().length) root = document.querySelector('.main-panel.active, .tab-panel.active') || document.querySelector('main');
  if (!root) return;
  if (!root.hasAttribute('tabindex')) root.tabIndex = -1;
  root.focus({ preventScroll: true });
}

/** Where focus was before it went to a message; used when the message goes. */
export function focusBack() {
  if (lastFocus?.isConnected && visible(lastFocus)) { focusNode(lastFocus); return; }
  focusRoot(document.querySelector('#checksPanel.active #checksMain, #homePanel.active'));
}

/** Run `fn` once `ready()` is true (a redraw is on its way), unless the person has done something else meanwhile. */
function when(ready, fn) {
  const mine = acted;
  let tries = 0;
  const tick = () => {
    if (acted !== mine) return;
    if (ready() || ++tries > TRIES) { setTimeout(() => { if (acted === mine) fn(); }, WAIT_MS * 2); return; }
    setTimeout(tick, WAIT_MS);
  };
  setTimeout(tick, WAIT_MS);
}

/** The card with focus is leaving: remember what comes after it, and focus that once it has gone. */
function moveOn(handle) {
  const card = document.activeElement?.closest?.(cardSelector(handle));
  const root = card?.closest(ROOTS);
  if (!root) return;
  held.set(handle, { root: root.id, grid: !!card.closest('.rp-check-row') });
  const wholeRow = card.closest('.ck-row[data-ck-type="ask"], .ck-row[data-ck-type="interp"]');
  const unit = wholeRow || card.closest('.rp-check-row') || card;
  const rest = controlsIn(root).filter(n => !unit.contains(n) && !n.closest(cardSelector(handle)));
  const follows = n => !!(unit.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
  const order = [...rest.filter(follows), ...rest.filter(n => !follows(n)).reverse()].map(signature);
  const sideItem = !!card.closest('.ck-detail') && card.dataset.ckType && card.dataset.ckType !== 'check';
  when(() => !card.isConnected, () => {
    if (!lost(root)) return; // the surface's own redraw already put focus somewhere useful
    if (sideItem && focusNode(root.querySelector('.ck-card.ck-selected'))) return;
    const now = controlsIn(root).filter(n => !n.closest(cardSelector(handle)));
    const next = order.map(sig => now.find(n => signature(n) === sig)).find(Boolean);
    if (!focusNode(next || now[0])) focusRoot(root);
  });
}

/** Undo: the card is back; focus it (its row in the Checks list, else its first option). */
function comeBack(handle) {
  const from = held.get(handle);
  const find = () => [...document.querySelectorAll(cardSelector(handle))].filter(n => n.getClientRects().length > 0);
  if (handle.startsWith('tickall#')) {
    when(() => true, () => focusNode(document.querySelector('#tdBody .td-review-tick-all')));
    return;
  }
  when(() => find().length > 0, () => {
    const cards = find();
    const here = cards.filter(n => n.closest(`#${from?.root}`));
    const card = here.find(n => !!n.closest('.rp-check-row') === from.grid) || here[0] || cards[0];
    if (!card) { if (lost()) focusBack(); return; }
    const row = card.closest('.ck-row[data-ck-type="ask"], .ck-row[data-ck-type="interp"]');
    const target = row?.querySelector('.ck-row-toggle') || card.querySelector('.rp-ask-options button') || controlsIn(card)[0];
    focusNode(target);
  });
}

/** Draw every surface again. A window with a text field in use is left alone after a write (nothing typed is lost). */
async function redrawAll(reason) {
  const [checks, home, detail] = await Promise.all([import('./checks-view.js'), import('./home-view.js'), import('./task-detail.js')]);
  checks.refreshChecksView();
  home.refreshHomeView();
  const a = document.activeElement;
  if (reason !== 'committed' || !a?.matches?.('input:not([type="checkbox"]), textarea, [contenteditable="true"]')) detail.redrawTaskDetail();
}

async function onChange(handle, reason) {
  const tickAll = handle.startsWith('tickall#'); // its button stays where it is and repaints itself (task-detail.js)
  if (reason === 'held') {
    if (tickAll) return;
    const shown = [...document.querySelectorAll(cardSelector(handle))].filter(n => n.getClientRects().length > 0);
    if (shown.some(n => n.closest('#checksMain') && !n.closest('.rp-check-row'))) ownItem.add(handle);
    else ownItem.delete(handle);
    moveOn(handle);
    // A card inside a list fades here; a whole Checks row leaves by its own fold (checks-view.js).
    const fading = [...document.querySelectorAll(cardSelector(handle))].filter(n => n.getClientRects().length > 0
      && !n.closest('.ck-row[data-ck-type="ask"], .ck-row[data-ck-type="interp"], .ck-detail [data-ck-type="ask"], .ck-detail [data-ck-type="interp"]'));
    if (fading.length && !reducedMotion()) {
      fading.forEach(n => n.classList.add('rp-ask-leaving'));
      setTimeout(() => redrawAll(reason), LEAVE_MS);
    } else redrawAll(reason);
    return;
  }
  if (reason === 'undone') {
    comeBack(handle);
    if (ownItem.has(handle)) { // answered from an epic's check list: that epic stays selected and open
      const checks = await import('./checks-view.js');
      checks.revealChecksItem(`${/#I/i.test(handle) ? 'interp' : 'ask'}:${handle}`);
    }
  }
  held.delete(handle);
  ownItem.delete(handle);
  if (!tickAll || reason === 'committed') redrawAll(reason);
}

if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => { if (!e.target.closest?.('.answer-toasts')) lastFocus = e.target; });
  for (const type of ['keydown', 'pointerdown']) document.addEventListener(type, () => { acted++; }, true);
  onPendingChange(onChange);
}
