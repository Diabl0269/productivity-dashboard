// home-jump.js — PRO147: a link goes to the thing it names. The view it lands in finds the item (landOn marks
// it), and Esc there goes back to the Overview, on the link that was followed.

import { getHomeView, setView, subscribe } from './home-state.js';
import { isTypingTarget, somethingOnTop } from './home-keys.js';
import { activeMainTab } from './state.js';

let back = null; // { view, key }

export function rememberReturn(view, key) { back = { view, key }; }

/** Scroll to the item, focus it and light it up for a moment. */
export function landOn(node) {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!node.hasAttribute('tabindex')) node.tabIndex = -1;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  node.classList.add('hm-landed');
  setTimeout(() => node.classList.remove('hm-landed'), 1600);
}

subscribe((e) => { if (e.type === 'view' && back && getHomeView() !== back.view) back = null; });

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !back || e.defaultPrevented || activeMainTab !== 'home') return;
  if (getHomeView() !== back.view || isTypingTarget(e.target) || somethingOnTop()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const { key } = back;
  back = null;
  setView('overview');
  requestAnimationFrame(() => document.querySelector(`[data-hm-key="${CSS.escape(key)}"]`)?.focus());
}, true);
