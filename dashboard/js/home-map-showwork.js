// home-map-showwork.js — the Home map's "Show work" switch (AGE410): work status (open-epic lines, counts, running
// dots) is hidden until you switch it on, so the first view is just the boxes and their arrows. The choice is kept
// in the browser between visits. The switch is a real button (role="switch"), so Space/Enter and screen readers work.

export const SHOW_WORK_KEY = 'hm-map-show-work';

/** Read the saved choice; off when nothing was saved or storage is unavailable. */
export function readShowWork(storage = globalThis.localStorage) {
  try { return storage?.getItem(SHOW_WORK_KEY) === '1'; } catch { return false; }
}

/** Save the choice; a failing store only means it is not remembered. */
export function writeShowWork(on, storage = globalThis.localStorage) {
  try { storage?.setItem(SHOW_WORK_KEY, on ? '1' : '0'); } catch { /* storage off: it still works for this visit */ }
}

/** The switch button; `onChange(on)` runs after each flip. */
export function makeShowWorkSwitch(initial, onChange) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'hmm-work-switch';
  b.dataset.hmKey = 'map-show-work';
  b.setAttribute('role', 'switch');
  const paint = (on) => {
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.innerHTML = '<span class="hmm-work-track" aria-hidden="true"><i></i></span><span class="hmm-work-text">Show work</span>';
  };
  let on = !!initial;
  paint(on);
  b.addEventListener('click', () => { on = !on; paint(on); onChange(on); });
  return b;
}
