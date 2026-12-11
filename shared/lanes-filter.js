/**
 * shared/lanes-filter.js (PRO148): the filter row of Home > Lanes. Pure: no DOM, so the dashboard and the tests share it.
 *
 *   LANE_STATES, DEFAULT_LANE_FILTER           the chips (one per item state the page shows) and the filter with nothing chosen
 *   laneFilterOn(f)                            -> true when any filter is chosen
 *   laneFilterIds(rows, f)                     -> Set of ticket ids that pass, or null when no filter is chosen
 *   laneFilterRows(rows, f)                    -> the rows that pass
 *   laneStateCounts(rows, f)                   -> { [state]: n } over the rows that pass every filter except the state chips
 *   laneCounts(rows, f)                        -> { shown, total } tickets of the page (a state this page holds, or a For you flag), with and without the filter
 *   laneFilterWords(f, laneName)               -> "lane Frontend, model sonnet"
 *   laneSummary({ shown, total, f, laneName }) -> "Showing 4 of 19 tickets: lane Frontend, model sonnet."
 *   laneOptions(lanes)                         -> [[slug, name]] for the Lane menu, from plan.lanes
 *   modelOptions(rows)                         -> the model tiers of the rows, sorted
 *
 * `rows` are shared/home-ticket-rows.js ticketRows(): each ticket has ONE state and a needsYou flag, so the chips mean what
 * they mean in Home > Tickets. The five states are the ones the page's sections hold: For you ("needs you": an open question
 * or a check to tick), Ready, Waiting, Running and In review. Later and Done are not on this page.
 */

import { filterRows, stateMatches } from './home-ticket-rows.js';

export const LANE_STATES = ['needs you', 'ready', 'waiting', 'running', 'in review'];
export const LANE_STATE_LABELS = Object.freeze({ 'needs you': 'For you', ready: 'Ready', waiting: 'Waiting', running: 'Running', 'in review': 'In review' });
/** The Lane menu's value for the lane of tickets that have none (plan.lanes calls it "No lane yet"). */
export const UNASSIGNED_LANE = 'unassigned';

export const DEFAULT_LANE_FILTER = Object.freeze({ text: '', states: [], lane: '', model: '' });

export const laneFilterOn = (f) => !!(f && (f.text || (f.states && f.states.length) || f.lane || f.model));

const laneOk = (r, lane) => !lane || (lane === UNASSIGNED_LANE ? !r.lane : r.lane === lane);

/** Rows passing the text, model and lane filters (not the state chips). */
function withoutStates(rows, f) {
  return filterRows(rows, { text: f.text, model: f.model }).filter(r => laneOk(r, f.lane));
}

export function laneFilterRows(rows, f) {
  const states = new Set((f.states || []).filter(s => LANE_STATES.includes(s)));
  return withoutStates(rows, f).filter(r => !states.size || stateMatches(r, states));
}

export function laneFilterIds(rows, f) {
  if (!laneFilterOn(f)) return null;
  return new Set(laneFilterRows(rows, f).map(r => r.id));
}

export function laneStateCounts(rows, f) {
  const base = withoutStates(rows, f);
  const counts = { all: base.filter(onPage).length };
  for (const s of LANE_STATES) counts[s] = base.filter(r => stateMatches(r, new Set([s]))).length;
  return counts;
}

const onPage = r => LANE_STATES.includes(r.state) || !!r.needsYou;

export function laneCounts(rows, f) {
  const mine = rows.filter(onPage);
  return { shown: laneFilterRows(mine, f).length, total: laneFilterRows(mine, DEFAULT_LANE_FILTER).length };
}

export function laneFilterWords(f, laneName = '') {
  const bits = [];
  if (f.text) bits.push(`matching "${f.text}"`);
  if (f.states && f.states.length) bits.push(`state ${LANE_STATES.filter(s => f.states.includes(s)).map(s => LANE_STATE_LABELS[s]).join(' or ')}`);
  if (f.lane) bits.push(`lane ${laneName || f.lane}`);
  if (f.model) bits.push(`model ${f.model}`);
  return bits.join(', ');
}

const fmt = n => n.toLocaleString('en-US');

export function laneSummary({ shown, total, f, laneName = '' }) {
  const noun = total === 1 ? 'ticket' : 'tickets';
  if (!laneFilterOn(f)) return `Showing all ${fmt(total)} ${noun}.`;
  return `Showing ${fmt(shown)} of ${fmt(total)} ${noun}: ${laneFilterWords(f, laneName)}.`;
}

export function laneOptions(lanes) {
  return (lanes || []).map(l => [l.lane, l.name || l.lane]);
}

export function modelOptions(rows) {
  return [...new Set(rows.filter(r => r.state !== 'done').map(r => r.model).filter(Boolean))].sort();
}
