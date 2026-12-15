// layout-mode.js — AGE454: the current layout (DOM side of layout.js): saved in localStorage `dashboard.layout`,
// applied as data-layout on <html> (index.html's head script does it before first paint), changed by the header
// toggle or Shift+L. Anything that draws differently per layout (nav-layout.js, checks-view.js) listens for LAYOUT_EVENT.

import {
  readLayout, writeLayout, normalizeLayout, otherLayout, effectiveLayout, toggleLabel, isLayoutKey, NARROW_MAX,
} from './layout.js';
import { isTypingTarget, somethingOnTop } from './home-keys.js';

export const LAYOUT_EVENT = 'dashboard:layout';

const store = () => { try { return window.localStorage; } catch { return null; } };
const narrowQuery = () => window.matchMedia?.(`(max-width: ${NARROW_MAX}px)`);

/** The layout the person chose (a narrow window still draws the top bar: see currentLayout). */
export function chosenLayout() {
  return normalizeLayout(document.documentElement.dataset.layout || readLayout(store()));
}

/** The layout drawn right now. */
export function currentLayout() {
  return effectiveLayout(chosenLayout(), !!narrowQuery()?.matches);
}

function paintToggle() {
  const btn = document.getElementById('layoutToggle');
  if (!btn) return;
  const layout = chosenLayout();
  const label = toggleLabel(layout);
  btn.setAttribute('aria-label', label);
  btn.title = `${label} (Shift+L)`;
  btn.setAttribute('aria-pressed', layout === 'side' ? 'true' : 'false');
}

function announce() {
  paintToggle();
  window.dispatchEvent(new CustomEvent(LAYOUT_EVENT, { detail: { layout: currentLayout() } }));
}

export function setLayout(layout) {
  const next = normalizeLayout(layout);
  document.documentElement.dataset.layout = next;
  const s = store();
  if (s) writeLayout(s, next);
  announce();
}

export function toggleLayout() { setLayout(otherLayout(chosenLayout())); }

const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/>'
  + '<path class="lt-side" d="M9 4v16"/><path class="lt-top" d="M3 9h18"/></svg>';

/** Build the header toggle (before the theme button) and listen for Shift+L and for the window crossing the narrow line. */
export function initLayoutMode() {
  document.documentElement.dataset.layout = chosenLayout();
  const buttons = document.querySelector('.header-top .buttons');
  if (buttons && !document.getElementById('layoutToggle')) {
    const btn = document.createElement('button');
    btn.id = 'layoutToggle';
    btn.type = 'button';
    btn.innerHTML = ICON;
    btn.addEventListener('click', toggleLayout);
    buttons.insertBefore(btn, buttons.firstChild);
  }
  paintToggle();
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !isLayoutKey(e) || isTypingTarget(e.target) || somethingOnTop()) return;
    e.preventDefault();
    toggleLayout();
  });
  narrowQuery()?.addEventListener?.('change', announce);
}
