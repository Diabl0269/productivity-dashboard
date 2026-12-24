// up-next-ui.js — AGE474: "Up next", the run order as one list (Home > Lanes in the top bar layout). First the Auto epics
// in the order they start (numbered; drag or Alt+Up / Alt+Down moves one), then the Ready epics with Auto off, then a
// button that shows the ones that are not Ready. The same data and rules as the Auto queue (auto-queue-ui.js) and Ready
// (epic-ready-ui.js) sections of the sidebar layout, so a move or a switch here is the same change there.

import { autoQueue, moveInQueue, flatTarget, flatStep } from '../../shared/auto-queue.js';
import { fullQueueTarget } from '../../shared/plan-scope.js';
import { bindReorderDrag } from './project-drag.js';
import { rememberRows, forgetRows, slideRows } from './auto-queue-ui.js';
import { buildAutoToggle, notReadyFold } from './epic-ready-ui.js';
import { el } from './run-plan-util.js';

const PRIORITY = { high: 'High', low: 'Low' };

/**
 * @param {object[]} readiness  plan.readiness of every epic
 * @param {{ idButton: (id: string) => HTMLElement, openTicket: (id: string) => void, redraw: () => void,
 *           apply: (changes: object[], note: string) => void, onAuto: (r: object, on: boolean) => void,
 *           shows?: (id: string) => boolean, folds?: { keyPrefix?: string, idPrefix?: string } }} ctx
 *   `shows` narrows the rows; a move among them is made in the whole queue, so the epics left out keep their places.
 */
export function renderUpNext(readiness, ctx) {
  const passes = r => !ctx.shows || ctx.shows(r.id);
  const full = autoQueue(readiness);
  const queue = full.filter(passes);
  const rest = readiness.filter(r => !r.auto && passes(r));
  const sec = el('div', 'un');
  sec.appendChild(el('p', 'rp-ready-note', 'Epics start from the top when they are Ready. Drag a row, or focus it and press Alt+Up / Alt+Down. With Auto off an epic waits for you to start it.'));
  const live = el('p', 'rp-aq-live');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  sec.appendChild(live);

  const move = (id, target) => {
    const from = queue.find(r => r.id === id);
    const at = ctx.shows ? fullQueueTarget(full, new Set(queue.map(r => r.id)), id, target) : target;
    const { order, changes } = moveInQueue(full, id, at);
    if (!changes.length) return false;
    const place = order.filter(x => queue.some(r => r.id === x)).indexOf(id) + 1;
    const now = target.priority === from.priority ? '' : `, now ${target.priority} priority`;
    ctx.apply(changes, `${id} moved to place ${place}${now}`);
    return true;
  };

  const row = (r, place) => {
    const li = el('li', `rp-aq-row un-row ${r.ready ? 'rp-ready-yes' : 'rp-ready-no'}`);
    li.dataset.epic = r.id;
    li.appendChild(el('span', 'rp-aq-grip', place ? '⋮⋮' : '')).setAttribute('aria-hidden', 'true');
    li.appendChild(el('span', 'un-place', place ? String(place) : '')).setAttribute('aria-hidden', 'true');
    li.appendChild(ctx.idButton(r.id));
    li.appendChild(el('span', 'rp-ready-name', r.title)).title = r.title;
    const chips = el('span', 'un-chips');
    if (place && PRIORITY[r.priority]) chips.appendChild(el('span', 'rp-chip rp-chip-later', PRIORITY[r.priority])).title = 'Auto priority (set in the epic\'s window, or by moving the row)';
    const why = (r.reasons || []).join('; ');
    chips.appendChild(el('span', 'rp-ready-state', r.ready ? 'Ready' : `Not ready${why ? `: ${why}` : ''}`)).title = why;
    li.append(el('span', 'rp-aq-lane', r.lane || 'no lane'), chips);
    li.appendChild(buildAutoToggle(r, (on) => { rememberRows(sec, r.id, false); ctx.onAuto(r, on); }));
    if (!place) { li.classList.add('un-off'); return li; }
    li.draggable = true;
    li.tabIndex = 0;
    li.setAttribute('aria-label', `${place} of ${queue.length}: ${r.id} ${r.title}. Alt plus arrow keys move it, Enter opens it.`);
    li.addEventListener('keydown', (e) => {
      if (e.target !== li) return;
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const target = flatStep(queue, r.id, e.key === 'ArrowUp' ? -1 : 1);
        if (!target) { live.textContent = `${r.id} is already ${e.key === 'ArrowUp' ? 'first' : 'last'}.`; return; }
        rememberRows(sec, r.id);
        if (!move(r.id, target)) forgetRows();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        ctx.openTicket(r.id);
      }
    });
    return li;
  };

  const list = el('ol', 'un-list un-queue');
  list.setAttribute('aria-label', 'Auto epics, in the order they start');
  queue.forEach((r, i) => list.appendChild(row(r, i + 1)));
  if (queue.length) sec.appendChild(list);
  else sec.appendChild(el('p', 'rp-aq-empty', full.length ? 'No epic with Auto on matches.' : 'No epic has Auto on, so nothing starts by itself. Turn Auto on for one below.'));

  const ready = rest.filter(r => r.ready);
  if (ready.length) {
    const off = el('ul', 'un-list');
    off.setAttribute('aria-label', 'Ready epics with Auto off');
    ready.forEach(r => off.appendChild(row(r, 0)));
    sec.appendChild(off);
  }
  const notReady = rest.filter(r => !r.ready);
  if (notReady.length) {
    const off = el('ul', 'un-list');
    off.setAttribute('aria-label', 'Epics that are not ready, Auto off');
    notReady.forEach(r => off.appendChild(row(r, 0)));
    sec.append(...notReadyFold(off, `${notReady.length} not ready, Auto off`, ctx.folds));
  }

  bindReorderDrag([list], {
    onDrop: (id, _list, index) => { if (!move(id, flatTarget(queue, id, index))) ctx.redraw(); },
    onCancel: () => ctx.redraw(),
  });
  slideRows(sec);
  return sec;
}
