// task-detail-fill.js - PRO177: an archived ticket opens as a stub (PRO168), which cannot say what its panes will
// hold (a review panel, links, checks arrive with the full ticket and would push everything down). So each pane
// waits under a loader, its space kept and its content unseen; when the full ticket arrives only the boxes that
// changed are swapped, and the frame (header, strip, tabs) is never touched.

import { loadingNode } from './loading.js';

const PENDING = 'td-pending';
const BOXES = '[data-pane="essentials"], [data-pane="work"], [data-pane="time"], '
  + '[data-subpane="thread"], [data-subpane="decisions"], [data-subpane="activity"]';
// Frames that stay: their children are compared one by one. Anything else that differs is swapped whole.
const FRAMES = '.td-tab-panes, .td-tab-pane, .td-subtab-panes, .td-subtab-pane, .td-essentials-sections, '
  + '.tc-field-section, .tc-field-list, .td-essentials-work-slot';

/** Put a loader over the panes a stub cannot fill yet. */
export function showPending(body) {
  for (const box of body?.querySelectorAll(BOXES) || []) {
    if (box.classList.contains(PENDING)) continue;
    box.classList.add(PENDING);
    box.appendChild(loadingNode());
  }
}

/** Remove the loaders; returns the boxes that had one (none: they are already filled). */
export function clearPending(body) {
  const boxes = [...(body?.querySelectorAll(`.${PENDING}`) || [])];
  for (const box of boxes) {
    box.querySelector('.load-wait')?.remove();
    box.classList.remove(PENDING);
  }
  return boxes;
}

/** Fade the filled content in. Call after patchBoxes, which matches boxes by their class. */
export function revealBoxes(boxes) {
  for (const box of boxes) box.classList.add('td-arrived');
}

const identity = (node) => [
  node.tagName, node.className, node.dataset.pane, node.dataset.subpane, node.dataset.essentialsSection,
  node.dataset.section, node.dataset.fieldId, node.dataset.workPanel,
].join('|');

// isEqualNode compares markup, not what a form control holds.
const values = (node) => JSON.stringify([node, ...node.querySelectorAll('input, textarea, select')]
  .map((c) => [c.value || '', !!c.checked]));

const same = (a, b) => a.isEqualNode(b) && values(a) === values(b);

/** Make `live` show what `fresh` (a detached build of the same panel) holds, keeping every node that is already right. */
export function patchBoxes(live, fresh) {
  const unused = [...live.children];
  [...fresh.children].forEach((next, i) => {
    const at = unused.findIndex((old) => identity(old) === identity(next));
    let node = next;
    if (at >= 0) {
      const old = unused.splice(at, 1)[0];
      if (same(old, next)) node = old;
      else if (old.matches(FRAMES)) { patchBoxes(old, next); node = old; }
      else old.replaceWith(next);
    }
    if (live.children[i] !== node) live.insertBefore(node, live.children[i] || null);
  });
  unused.forEach((old) => old.remove());
}

/** The focus strip's cost chip fills itself after a lookup: carry a filled one over, so it does not blink out. */
export function keepFilled(live, fresh, selector) {
  const was = live.querySelector(selector);
  const next = fresh.querySelector(selector);
  if (was?.textContent && next && !next.textContent) next.replaceWith(was.cloneNode(true));
}
