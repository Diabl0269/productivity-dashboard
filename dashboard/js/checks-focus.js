// checks-focus.js — AGE584: small focus helpers both looks of the Checks page share (checks-rows.js, checks-layout.js).

const FOCUSABLE = 'input, textarea, select, button, a[href], audio[controls], video[controls], [tabindex="0"]';
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'range', 'file']);

/** Is this a field you type in (so arrows and letters belong to it)? A tick box is not. */
export function isTextField(t) {
  if (!t) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  return t.tagName === 'INPUT' && !NOT_TEXT.has(t.type);
}

/** The controls inside `box` that focus can reach now, in order (hidden and disabled ones left out). */
export function controlsOf(box) {
  return [...(box?.querySelectorAll(FOCUSABLE) || [])].filter(n => !n.disabled && n.getClientRects().length > 0);
}

/** Names one control inside `box` so the same one can be found after a redraw: its name, and which of that name it is. */
export function signature(box, node) {
  const name = n => `${n.tagName}|${n.getAttribute('aria-label') || n.dataset.option || n.textContent.trim() || n.getAttribute('href') || ''}`;
  const same = controlsOf(box).filter(n => name(n) === name(node));
  return `${name(node)}|${same.indexOf(node)}`;
}
