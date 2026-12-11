// home-jump.js — PRO147: a link goes to the thing it names. The view it lands in finds the item (landOn marks
// it), and Esc there goes back to the Overview, on the link that was followed.

import { getHomeView, setView, subscribe } from './home-state.js';
import { isTypingTarget, somethingOnTop } from './home-keys.js';
import { activeMainTab } from './state.js';

let back = null; // { view, key }

export function rememberReturn(view, key) { back = { view, key }; }

/**
 * Focus the item, scroll its top to just below the sticky section nav (PRO158; as far as the scroll range allows)
 * and light it up for a moment: the whole item, or only its title when it does not fit in the window.
 */
export function landOn(node) {
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!node.hasAttribute('tabindex')) node.tabIndex = -1;
  node.focus({ preventScroll: true });
  const head = node.querySelector(':scope > .rp-title') || node.querySelector(':scope > .rp-row') || node;
  const scroller = node.closest('.hm-centre');
  const navHeight = () => { const v = scroller?.querySelector('.hm-view:not(.hm-leave)'); return v?.querySelector('.hl-nav')?.offsetHeight || v?.querySelector('.hl-nav-row')?.offsetHeight || 0; }; // a phone: the nav is display: contents, only its row is sticky
  const tall = () => !!scroller && node.offsetHeight > scroller.clientHeight - navHeight() - 8;
  const place = (behavior) => {
    if (!scroller) { node.scrollIntoView({ block: 'start', behavior }); return; }
    const box = scroller.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    scroller.scrollTo({ top: scroller.scrollTop + r.top - box.top - navHeight() - 8, behavior });
  };
  place(still ? 'auto' : 'smooth');
  const mark = tall() ? head : node;
  mark.classList.add('hm-landed');
  setTimeout(() => mark.classList.remove('hm-landed'), 1600);
  if (!scroller) return;
  // Lines that arrive after the draw (build notes, media) can push the item off its line: put it back, unless the
  // reader has already moved.
  const moved = new AbortController();
  for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, () => moved.abort(), { signal: moved.signal, capture: true, passive: true });
  for (const [ms, last] of [[600, false], [1200, true]]) {
    setTimeout(() => {
      if (!moved.signal.aborted && node.isConnected) {
        const box = scroller.getBoundingClientRect();
        const off = node.getBoundingClientRect().top - box.top - navHeight() - 8;
        if (Math.abs(off) > 2) place('auto');
      }
      if (last) moved.abort();
    }, ms);
  }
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
