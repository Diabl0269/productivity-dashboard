// auto-queue-ui.js — the Plan page's "Auto queue": every epic with Auto on, grouped High / Normal / Low,
// reordered by drag (project-drag.js) or Alt+ArrowUp/Down. Order rules and moves: shared/auto-queue.js.

import { autoQueue, groupQueue, moveInQueue, stepTarget } from '../../shared/auto-queue.js';
import { fullQueueTarget } from '../../shared/plan-scope.js';
import { bindReorderDrag, playFlip } from './project-drag.js';

const GROUPS = [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// Set before the page redraws (a keyboard move, an Auto switch); the redraw slides rows from here and refocuses the row.
let pending = null;

/** Remember where every row of `sec` is now. `focus`: put focus back on row `id` after the redraw. */
export function rememberRows(sec, id, focus = true) {
  pending = { id, focus, rects: new Map([...sec.querySelectorAll('[data-epic]')].map(x => [x.dataset.epic, x.getBoundingClientRect()])) };
}

export function forgetRows() { pending = null; }

/** After that redraw: slide the rows of the new `sec` from their old places, and refocus the moved one. */
export function slideRows(sec) {
  if (!pending) return;
  const { id, rects, focus } = pending;
  pending = null;
  requestAnimationFrame(() => {
    playFlip([...sec.querySelectorAll('[data-epic]')], rects);
    if (focus) sec.querySelector(`[data-epic="${CSS.escape(id)}"]`)?.focus({ preventScroll: false });
  });
}

/**
 * @param {object[]} readiness  plan.readiness
 * @param {{ idButton: (id: string) => HTMLElement,
 *           openTicket: (id: string) => void,
 *           apply: (changes: {id: string, priority: string, autoRank: number}[], note: string) => void,
 *           redraw: () => void,
 *           shows?: (id: string) => boolean }} ctx  `shows` narrows the rows shown (Home's selected place);
 *   a move among the shown rows is made in the whole queue, so the epics left out keep their places.
 */
export function renderAutoQueue(readiness, ctx) {
  const full = autoQueue(readiness);
  const queue = ctx.shows ? full.filter(r => ctx.shows(r.id)) : full;
  const sec = el('section', 'rp-aq');
  sec.setAttribute('aria-label', 'Auto queue');
  sec.appendChild(el('h3', 'rp-aq-title', 'Auto queue'));
  if (!queue.length) {
    sec.appendChild(el('p', 'rp-aq-empty', "No epics on Auto. Tick Auto in an epic's window."));
    return sec;
  }
  sec.appendChild(el('p', 'rp-ready-note',
    'Epics start from the top. Drag a row, or focus it and press Alt+Up / Alt+Down; moving it into another group changes its priority.'));
  const live = el('p', 'rp-aq-live');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');
  sec.appendChild(live);

  const groups = groupQueue(queue);
  const lists = [];
  const move = (id, target) => {
    const at = ctx.shows ? fullQueueTarget(full, new Set(queue.map(r => r.id)), id, target) : target;
    const { changes } = moveInQueue(full, id, at);
    if (!changes.length) return false;
    const label = GROUPS.find(g => g[0] === target.priority)[1];
    ctx.apply(changes, `${id} moved to ${label}, place ${target.index + 1}`);
    return true;
  };

  for (const [key, label] of GROUPS) {
    const group = el('div', 'rp-aq-group');
    group.appendChild(el('h4', 'rp-aq-group-title', `${label} (${groups[key].length})`));
    const list = el('ul', 'rp-aq-list');
    list.dataset.priority = key;
    list.setAttribute('aria-label', `${label} priority`);
    for (const r of groups[key]) {
      const li = el('li', `rp-aq-row ${r.ready ? 'rp-ready-yes' : 'rp-ready-no'}`);
      li.dataset.epic = r.id;
      li.draggable = true;
      li.tabIndex = 0;
      li.setAttribute('aria-label', `${r.id} ${r.title}, ${label} priority, place ${groups[key].indexOf(r) + 1} of ${groups[key].length}. Alt plus arrow keys move it, Enter opens it.`);
      li.appendChild(el('span', 'rp-aq-grip', '⋮⋮')).setAttribute('aria-hidden', 'true');
      li.appendChild(ctx.idButton(r.id));
      li.appendChild(el('span', 'rp-ready-name', r.title));
      li.appendChild(el('span', 'rp-aq-lane', r.lane || 'no lane'));
      li.appendChild(el('span', 'rp-ready-state', r.ready ? 'Ready' : 'Not ready'));
      li.addEventListener('keydown', (e) => {
        if (e.target !== li) return;
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          const target = stepTarget(queue, r.id, e.key === 'ArrowUp' ? -1 : 1);
          if (!target) { live.textContent = `${r.id} is already ${e.key === 'ArrowUp' ? 'first' : 'last'}.`; return; }
          rememberRows(sec, r.id);
          if (!move(r.id, target)) forgetRows();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          ctx.openTicket(r.id);
        }
      });
      list.appendChild(li);
    }
    group.appendChild(list);
    sec.appendChild(group);
    lists.push(list);
  }

  bindReorderDrag(lists, {
    onDrop: (id, listEl, index) => { move(id, { priority: listEl.dataset.priority, index }); },
    onCancel: () => ctx.redraw(),
  });

  slideRows(sec);
  return sec;
}
