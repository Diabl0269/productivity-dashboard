// home-folds.js (AGE196) — makes a section of How it runs fold: a fold arrow on its title row (vertically centred, same
// `.hr-fold-btn` as the rows) and its body in the same animated grid-rows fold as the rows (`.hr-fold`, `data-open`).
// The pure state of all folds, and the one "Collapse all / Expand all" button, is shared/home-folds.js.

import { createFoldSet } from '../../shared/home-folds.js';

export { createFoldSet };

const ARROW = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

function el(tag, className) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  return n;
}

/**
 * Make `wrap` fold. Its title (`title`, an element inside `wrap`) moves into a row with the fold arrow; every other child of
 * `wrap` (after the row) goes into the fold. When `row` is given (an existing title row of `wrap`) the arrow is put at its start
 * and `title` is not moved. A section that is thrown away sets `wrap.dataset.gone` so the set forgets it. Returns { isOpen, setOpen, button }.
 * @param {HTMLElement} wrap
 * @param {{ title: string, label: string, set?: object, key: string, row?: HTMLElement, titleEl?: HTMLElement, open?: boolean, onToggle?: () => void }} o
 */
export function makeFoldable(wrap, { label, set, key, row = null, titleEl = null, open = true, onToggle = null }) {
  let head = row;
  if (!head) {
    head = el('div', 'hr-fold-row');
    wrap.insertBefore(head, wrap.firstChild);
    if (titleEl) head.appendChild(titleEl);
  } else head.classList.add('hr-fold-row');
  const btn = el('button', 'hr-btn hr-fold-btn hr-sec-fold-btn');
  btn.type = 'button';
  btn.dataset.hmKey = `fold-section-${key}`;
  btn.innerHTML = ARROW;
  head.insertBefore(btn, head.firstChild);
  const fold = el('div', 'hr-fold hr-sec-fold');
  const inner = el('div', 'hr-fold-in hr-sec-fold-in');
  fold.appendChild(inner);
  let n = head.nextSibling;
  while (n) { const next = n.nextSibling; inner.appendChild(n); n = next; }
  wrap.appendChild(fold);
  const isOpen = () => fold.dataset.open === 'true';
  const setOpen = (on) => {
    fold.dataset.open = String(on);
    fold.inert = !on;
    btn.setAttribute('aria-expanded', String(on));
    btn.setAttribute('aria-label', `${on ? 'Fold' : 'Unfold'} ${label}`);
    onToggle?.();
  };
  setOpen(open);
  btn.addEventListener('click', () => setOpen(!isOpen()));
  const handle = { isOpen, setOpen, button: btn, alive: () => !wrap.dataset.gone };
  set?.add(handle);
  return handle;
}
