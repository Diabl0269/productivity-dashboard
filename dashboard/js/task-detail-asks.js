// task-detail-asks.js — AGE431: a ticket's open questions inside its window, as the same cards Lanes draws
// (asks-strip.js renderAskCard, interpretation-card.js renderInterpretationCard), like its review checks
// (task-detail-checks.js). One renderer, two places. An epic also shows its children's open questions.

import { asksFromState, allAsksFromState, renderAskCard } from './asks-strip.js';
import { interpretationsFromState, allInterpretationsFromState, renderInterpretationCard } from './interpretation-card.js';
import { list as storeList } from './ticket-store.js';

const LEAVE_MS = 180;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The ids of a ticket and everything under it (an epic's tasks and their subtasks). */
export function ticketFamily(state, id) {
  const all = storeList({ filter: t => !!t?.taskId });
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const t of all) if (t.parentId && ids.has(t.parentId) && !ids.has(t.taskId)) { ids.add(t.taskId); grew = true; }
  }
  return ids;
}

/**
 * Open question and interpretation cards that belong to this ticket (an epic: and to its children).
 * `held`: an answered one still waiting for its Undo too (its card is not drawn, but the question is still open).
 */
export function ticketAskCards(state, task, { held = false } = {}) {
  const id = task?.taskId;
  if (!id || !state?.tasks) return { asks: [], interps: [] };
  const family = task.type === 'epic' ? ticketFamily(state, id) : new Set([id]);
  return {
    asks: (held ? allAsksFromState : asksFromState)(state).filter(c => c.members.some(m => family.has(m.id))),
    interps: (held ? allInterpretationsFromState : interpretationsFromState)(state).filter(i => family.has(i.id)),
  };
}

/** `ticket#key` for every open ask of this ticket the window draws as a card (its text line is then dropped). */
export function cardAskKeys(task, cards) {
  const keys = new Set();
  for (const c of cards.asks) for (const m of c.members) if (m.id === task.taskId) keys.add(String(m.key));
  return keys;
}

/**
 * The question cards for one ticket window, or null when it has none. `refresh` redraws the window; when the
 * answered card has left the list it fades out first (not with reduced motion).
 * @param {object} task
 * @param {{ getState: () => object, refresh: () => void }} opts
 */
export function buildAskCards(task, { getState, refresh }) {
  const state = getState();
  const { asks, interps } = ticketAskCards(state, task);
  if (!asks.length && !interps.length) return null;
  const list = document.createElement('ol');
  list.className = 'rp-review-list td-ask-list';
  list.dataset.tdAsks = task.taskId;
  const redraw = () => {
    const now = ticketAskCards(getState(), task);
    const still = new Set([...now.asks.map(c => c.members.map(m => `${m.id}#${m.key}`).join('+')), ...now.interps.map(i => `${i.id}#${i.key}`)]);
    const gone = [...list.children].filter(li => !still.has(li.dataset.ask || li.dataset.interpretation));
    if (!gone.length || reducedMotion()) { refresh(); return; }
    gone.forEach(li => li.classList.add('td-ask-leaving'));
    setTimeout(refresh, LEAVE_MS);
  };
  const all = [...asks.map(card => ({ card, at: card.at || '', ask: true })), ...interps.map(card => ({ card, at: card.at || '', ask: false }))];
  all.sort((a, b) => ((a.at || '9999') < (b.at || '9999') ? -1 : (a.at || '9999') > (b.at || '9999') ? 1 : 0));
  for (const x of all) {
    list.appendChild(x.ask ? renderAskCard(state, x.card, redraw, 'ticket') : renderInterpretationCard(state, x.card, redraw));
  }
  return list;
}
