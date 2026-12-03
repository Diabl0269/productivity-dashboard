// home-view-memory.js — brings each Home view back as it was left (PRO141): the centre's scroll and what
// the view's saveState() returns. Saved on scroll, on leaving the view and when the page is hidden.
// A view that fills in later (tasks still loading) is too short to scroll at first: the target stays
// pending and is applied as the content grows, until reached or until the person takes over.

import { homeView, getViewMemory, setViewMemory } from './home-state.js';

const GIVE_UP_MS = 5000;
const TAKE_OVER = ['wheel', 'pointerdown', 'keydown', 'touchstart'];

/**
 * @param {HTMLElement} centre the scrolling zone
 * @param {() => ({id, el, def, project}|null)} current the mounted view
 * @param {() => boolean} isShowing whether the Home tab shows (a hidden one reads scroll 0)
 */
export function createViewMemory(centre, current, isShowing) {
  let pending = null; // { view, top, off() }
  let timer = 0;

  function stop() {
    pending?.off();
    pending = null;
  }

  /** The entry's project is the one it was mounted for; at first load it may not be known yet. */
  function save(entry = current()) {
    if (!entry) return;
    const patch = {};
    if (isShowing()) patch.scroll = pending?.view === entry ? pending.top : centre.scrollTop;
    const extra = homeView(entry.id)?.saveState?.(entry.el);
    if (extra) patch.extra = extra;
    setViewMemory(entry.project, entry.id, patch);
  }

  function restoreExtra(entry) {
    const { extra } = getViewMemory(entry.project, entry.id);
    if (extra) homeView(entry.id)?.restoreState?.(extra);
  }

  function restoreScroll(entry) {
    stop();
    const top = getViewMemory(entry.project, entry.id).scroll || 0;
    centre.scrollTop = top;
    if (!top || Math.abs(centre.scrollTop - top) <= 1) return;
    const apply = () => {
      centre.scrollTop = top;
      if (Math.abs(centre.scrollTop - top) <= 1) stop();
    };
    const grown = new MutationObserver(apply);
    grown.observe(entry.el, { childList: true, subtree: true });
    const timeout = setTimeout(stop, GIVE_UP_MS);
    TAKE_OVER.forEach(t => window.addEventListener(t, stop, { capture: true, passive: true }));
    pending = {
      view: entry,
      top,
      off() {
        grown.disconnect();
        clearTimeout(timeout);
        TAKE_OVER.forEach(t => window.removeEventListener(t, stop, { capture: true }));
      },
    };
  }

  centre.addEventListener('scroll', () => {
    const entry = current();
    if (!entry || !isShowing() || pending) return;
    clearTimeout(timer);
    const top = centre.scrollTop;
    timer = setTimeout(() => { if (current() === entry) setViewMemory(entry.project, entry.id, { scroll: top }); }, 150);
  }, { passive: true });
  // A link to one item (PRO147) beats the remembered scroll.
  document.addEventListener('hm:open', (e) => { if (e.detail?.focus) stop(); });
  const leaving = () => save();
  window.addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leaving(); });

  return { save, restoreExtra, restoreScroll };
}
