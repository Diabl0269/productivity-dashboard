/**
 * shared/home-ticket-params.js (PRO119): the Tickets view's filters, sort and grouping as short URL
 * parameters (all prefixed `t`), so a view can be linked and remembered. Pure: no DOM.
 *
 *   ?tq=mixer&tstate=running,ready&ttype=epic&tgroup=epic&tsort=updated&tdir=asc&tdone=1&tlane=x&tmodel=opus&tlabel=y&tproject=p&tblocked=1&tcheck=1&tnote=1&tcreated=7&tupdated=older
 *
 *   DEFAULT_TICKET_VIEW                       the view with nothing chosen
 *   parseTicketParams(search)                 -> a view ({ text, states, types, group, sort, dir, showDone, lane, model, label, project, blocked, hasCheck, hasNote, created, updated }); bad values fall back to the default
 *   ticketParamsString(view)                  -> 'tstate=ready&tgroup=epic' (only what differs from the default; '' when nothing)
 *   hasTicketParams(search)                   -> true when any `t` parameter is present
 *   withTicketParams(search, view)            -> a full query string ('?a=b&tq=...' or '') with the `t` parameters replaced
 *   stripTicketParams(params)                 -> deletes every `t` parameter from a URLSearchParams
 *
 * PRO148: the Lanes view's filter row keeps its own `l` parameters the same way (?lq=mixer&lstate=ready,waiting&llane=frontend&lmodel=opus):
 *   parseLaneParams(search) / laneParamsString(f) / hasLaneParams(search) / withLaneParams(search, f) / stripLaneParams(params)
 * Each family leaves the other's parameters alone.
 */

import { STATES, GROUPS, SORT_KEYS, TYPES } from './home-ticket-rows.js';
import { LANE_STATES, DEFAULT_LANE_FILTER } from './lanes-filter.js';

const KEYS = ['tq', 'tstate', 'ttype', 'tgroup', 'tsort', 'tdir', 'tdone', 'tlane', 'tmodel', 'tlabel', 'tproject', 'tblocked', 'tcheck', 'tnote', 'tcreated', 'tupdated'];
const RANGE_VALUES = ['7', '30', 'older'];

export const DEFAULT_TICKET_VIEW = Object.freeze({
  text: '', states: [], types: [], group: 'none', sort: 'updated', dir: 'desc', showDone: false, lane: '', model: '', label: '', project: '', blocked: false, hasCheck: false, hasNote: false, created: '', updated: '',
});

/** The direction a column starts in when first clicked: dates newest first, the rest A to Z. */
export const defaultDir = key => (key === 'updated' ? 'desc' : 'asc');

const list = (value, allowed) => [...new Set(String(value || '').split(',').map(s => s.trim()).filter(s => allowed.includes(s)))];

export function parseTicketParams(search) {
  const p = new URLSearchParams(search || '');
  const sort = SORT_KEYS.includes(p.get('tsort')) ? p.get('tsort') : DEFAULT_TICKET_VIEW.sort;
  const dir = ['asc', 'desc'].includes(p.get('tdir')) ? p.get('tdir') : defaultDir(sort);
  return {
    text: (p.get('tq') || '').slice(0, 200),
    states: list(p.get('tstate'), STATES),
    types: list(p.get('ttype'), TYPES),
    group: GROUPS.includes(p.get('tgroup')) ? p.get('tgroup') : DEFAULT_TICKET_VIEW.group,
    sort,
    dir,
    showDone: p.get('tdone') === '1',
    lane: (p.get('tlane') || '').slice(0, 80),
    model: (p.get('tmodel') || '').slice(0, 40),
    label: (p.get('tlabel') || '').slice(0, 80),
    project: (p.get('tproject') || '').slice(0, 80),
    blocked: p.get('tblocked') === '1',
    hasCheck: p.get('tcheck') === '1',
    hasNote: p.get('tnote') === '1',
    created: RANGE_VALUES.includes(p.get('tcreated')) ? p.get('tcreated') : '',
    updated: RANGE_VALUES.includes(p.get('tupdated')) ? p.get('tupdated') : '',
  };
}

function entries(view) {
  const v = { ...DEFAULT_TICKET_VIEW, ...view };
  const out = [];
  if (v.text) out.push(['tq', v.text]);
  if (v.states.length) out.push(['tstate', STATES.filter(s => v.states.includes(s)).join(',')]);
  if (v.types.length) out.push(['ttype', TYPES.filter(s => v.types.includes(s)).join(',')]);
  if (v.group !== DEFAULT_TICKET_VIEW.group) out.push(['tgroup', v.group]);
  if (v.sort !== DEFAULT_TICKET_VIEW.sort) out.push(['tsort', v.sort]);
  if (v.dir !== defaultDir(v.sort)) out.push(['tdir', v.dir]);
  if (v.showDone) out.push(['tdone', '1']);
  if (v.lane) out.push(['tlane', v.lane]);
  if (v.model) out.push(['tmodel', v.model]);
  if (v.label) out.push(['tlabel', v.label]);
  if (v.project) out.push(['tproject', v.project]);
  if (v.blocked) out.push(['tblocked', '1']);
  if (v.hasCheck) out.push(['tcheck', '1']);
  if (v.hasNote) out.push(['tnote', '1']);
  if (v.created) out.push(['tcreated', v.created]);
  if (v.updated) out.push(['tupdated', v.updated]);
  return out;
}

export function ticketParamsString(view) {
  return entries(view).map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%2C/g, ',')}`).join('&');
}

export function hasTicketParams(search) {
  const p = new URLSearchParams(search || '');
  return KEYS.some(k => p.has(k));
}

export function stripTicketParams(params) {
  for (const k of KEYS) params.delete(k);
  return params;
}

export function withTicketParams(search, view) {
  const p = stripTicketParams(new URLSearchParams(search || ''));
  const rest = p.toString();
  const mine = ticketParamsString(view);
  const all = [rest, mine].filter(Boolean).join('&');
  return all ? `?${all}` : '';
}

// ===== PRO148: Home > Lanes filter row =====

const LANE_KEYS = ['lq', 'lstate', 'llane', 'lmodel'];

export function parseLaneParams(search) {
  const p = new URLSearchParams(search || '');
  return {
    text: (p.get('lq') || '').slice(0, 200),
    states: list(p.get('lstate'), LANE_STATES),
    lane: (p.get('llane') || '').slice(0, 80),
    model: (p.get('lmodel') || '').slice(0, 40),
  };
}

export function laneParamsString(f) {
  const v = { ...DEFAULT_LANE_FILTER, ...f };
  const out = [];
  if (v.text) out.push(['lq', v.text]);
  if (v.states.length) out.push(['lstate', LANE_STATES.filter(s => v.states.includes(s)).join(',')]);
  if (v.lane) out.push(['llane', v.lane]);
  if (v.model) out.push(['lmodel', v.model]);
  return out.map(([k, x]) => `${k}=${encodeURIComponent(x).replace(/%2C/g, ',')}`).join('&');
}

export function hasLaneParams(search) {
  const p = new URLSearchParams(search || '');
  return LANE_KEYS.some(k => p.has(k));
}

export function stripLaneParams(params) {
  for (const k of LANE_KEYS) params.delete(k);
  return params;
}

export function withLaneParams(search, f) {
  const rest = stripLaneParams(new URLSearchParams(search || '')).toString();
  const all = [rest, laneParamsString(f)].filter(Boolean).join('&');
  return all ? `?${all}` : '';
}
