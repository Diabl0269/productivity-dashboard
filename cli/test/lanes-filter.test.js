/**
 * PRO148: the Home > Lanes filter row. The filter over ticket rows, the words of its summary line, how it narrows a plan
 * (shared/plan-scope.js `extra`), its address parameters (lq, lstate, llane, lmodel) and the remembered fold map.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LANE_STATES, DEFAULT_LANE_FILTER, laneFilterOn, laneFilterIds, laneStateCounts, laneCounts, laneSummary, laneFilterWords, laneOptions, modelOptions,
} from '../../shared/lanes-filter.js';
import {
  parseLaneParams, laneParamsString, hasLaneParams, withLaneParams, stripLaneParams, stripTicketParams, parseTicketParams, hasTicketParams,
} from '../../shared/home-ticket-params.js';
import { scopePlan, scopeForYou, combineTests } from '../../shared/plan-scope.js';
import { parseFoldMap } from '../../shared/home-folds.js';

const row = (id, o = {}) => ({
  id, title: `Title ${id}`, type: 'epic', state: 'ready', needsYou: false, lane: '', model: '', labels: [], description: '', epicId: id, epicTitle: '', placeName: '', project: '', ...o,
});
const rows = [
  row('A1', { lane: 'frontend', model: 'sonnet' }),
  row('A2', { lane: 'frontend', model: 'opus', state: 'waiting' }),
  row('A3', { lane: 'backend', model: 'sonnet', state: 'running' }),
  row('A4', { lane: 'backend', model: 'opus', state: 'in review' }),
  row('A5', { lane: '', model: '', state: 'ready', needsYou: true }),
  row('A6', { lane: 'frontend', model: 'sonnet', state: 'later' }),
  row('A7', { lane: 'frontend', model: 'sonnet', state: 'done' }),
];
const f = (o) => ({ ...DEFAULT_LANE_FILTER, states: [], ...o });
const ids = (set) => [...set].sort();

test('no filter chosen: the filter is off and picks nothing', () => {
  assert.equal(laneFilterOn(DEFAULT_LANE_FILTER), false);
  assert.equal(laneFilterIds(rows, DEFAULT_LANE_FILTER), null);
});

test('the chips are the five item states the page holds', () => {
  assert.deepEqual(LANE_STATES, ['needs you', 'ready', 'waiting', 'running', 'in review']);
});

test('lane, model, state and text each narrow; they combine', () => {
  assert.deepEqual(ids(laneFilterIds(rows, f({ lane: 'frontend' }))), ['A1', 'A2', 'A6']); // the done one stays out
  assert.deepEqual(ids(laneFilterIds(rows, f({ model: 'opus' }))), ['A2', 'A4']);
  assert.deepEqual(ids(laneFilterIds(rows, f({ lane: 'frontend', model: 'sonnet' }))), ['A1', 'A6']);
  assert.deepEqual(ids(laneFilterIds(rows, f({ states: ['running', 'in review'] }))), ['A3', 'A4']);
  assert.deepEqual(ids(laneFilterIds(rows, f({ text: 'a4' }))), ['A4']);
  assert.deepEqual(ids(laneFilterIds(rows, f({ text: 'title a3' }))), ['A3']);
});

test('the For you chip follows the needs-you flag, the Ready chip the one state', () => {
  assert.deepEqual(ids(laneFilterIds(rows, f({ states: ['needs you'] }))), ['A5']);
  assert.deepEqual(ids(laneFilterIds(rows, f({ states: ['ready'] }))), ['A1', 'A5']);
});

test('the "unassigned" lane is the tickets with no lane', () => {
  assert.deepEqual(ids(laneFilterIds(rows, f({ lane: 'unassigned' }))), ['A5']);
});

test('state counts ignore the state chips but obey the other filters; All is the page tickets', () => {
  const c = laneStateCounts(rows, f({ lane: 'frontend', states: ['running'] }));
  assert.deepEqual(c, { all: 2, 'needs you': 0, ready: 1, waiting: 1, running: 0, 'in review': 0 }); // A6 is "later": not on this page
  assert.equal(laneStateCounts(rows, DEFAULT_LANE_FILTER).all, 5);
});

test('summary line: counts the tickets of the page and says the filters in words', () => {
  assert.deepEqual(laneCounts(rows, f({ lane: 'frontend', model: 'sonnet' })), { shown: 1, total: 5 });
  assert.equal(laneSummary({ shown: 4, total: 19, f: f({ lane: 'frontend', model: 'sonnet' }), laneName: 'Frontend' }), 'Showing 4 of 19 tickets: lane Frontend, model sonnet.');
  assert.equal(laneSummary({ shown: 19, total: 19, f: DEFAULT_LANE_FILTER }), 'Showing all 19 tickets.');
  assert.equal(laneSummary({ shown: 1, total: 1, f: DEFAULT_LANE_FILTER }), 'Showing all 1 ticket.');
  assert.equal(laneFilterWords(f({ text: 'oven', states: ['needs you', 'ready'] })), 'matching "oven", state For you or Ready');
});

test('menus: lanes by slug and name, models sorted and unique', () => {
  assert.deepEqual(laneOptions([{ lane: 'frontend', name: 'Frontend' }, { lane: 'unassigned', name: 'No lane yet' }]), [['frontend', 'Frontend'], ['unassigned', 'No lane yet']]);
  assert.deepEqual(modelOptions(rows), ['opus', 'sonnet']);
});

// ===== narrowing a plan =====

const doc = { sections: [{ id: 'todo', tasks: [{ id: 'E1', type: 'epic' }, { id: 'T1', type: 'task', parentId: 'E1' }, { id: 'E2', type: 'epic' }] }] };
const plan = {
  lanes: [
    { lane: 'a', name: 'A', now: [{ id: 'E1' }], later: [], laterEpics: [] },
    { lane: 'b', name: 'B', now: [{ id: 'E2' }], later: [], laterEpics: [] },
  ],
  readiness: [{ id: 'E1', ready: true }, { id: 'E2', ready: true }],
  review: [{ id: 'T1' }, { id: 'E2' }], openChecks: [], doneEpics: [], picks: [],
};

test('scopePlan with only the extra test narrows lanes, readiness and review by direct id match, lanes keep their colour index', () => {
  const out = scopePlan(plan, doc, null, id => id === 'E2');
  assert.deepEqual(out.lanes.map(l => [l.lane, l.index]), [['b', 1]]);
  assert.deepEqual(out.readiness.map(r => r.id), ['E2']);
  assert.deepEqual(out.review.map(r => r.id), ['E2']);
});

test('scopePlan with a place and the extra test needs both; without either it is unchanged', () => {
  const out = scopePlan(plan, doc, new Set(['E1']), id => id === 'T1');
  assert.deepEqual(out.review.map(r => r.id), ['T1']); // T1 is under E1 (place) and picked
  assert.deepEqual(out.lanes, []);
  assert.deepEqual(scopePlan(plan, doc, null).lanes.map(l => l.lane), ['a', 'b']);
});

test('scopeForYou and combineTests take the extra test too', () => {
  const asks = [{ ids: ['E1'] }, { ids: ['E2'] }];
  assert.deepEqual(scopeForYou(doc, null, asks, [{ id: 'E1' }, { id: 'E2' }], id => id === 'E1'), { asks: [asks[0]], interps: [{ id: 'E1' }] });
  assert.equal(combineTests(doc, null, null)('anything'), true);
  assert.equal(combineTests(doc, new Set(['E1']), id => id === 'T1')('T1'), true);
  assert.equal(combineTests(doc, new Set(['E1']), id => id === 'T1')('E2'), false);
});

// ===== the address =====

test('lane params: nothing chosen writes nothing; a filter survives the round trip', () => {
  assert.equal(laneParamsString(DEFAULT_LANE_FILTER), '');
  assert.deepEqual(parseLaneParams(''), { text: '', states: [], lane: '', model: '' });
  const view = { text: 'oven fan', states: ['needs you', 'in review'], lane: 'frontend', model: 'opus' };
  const s = laneParamsString(view);
  assert.equal(s, 'lq=oven%20fan&lstate=needs%20you,in%20review&llane=frontend&lmodel=opus');
  assert.deepEqual(parseLaneParams(`?${s}`), view);
  assert.equal(hasLaneParams(`?${s}`), true);
  assert.equal(hasLaneParams('?tq=x&where=oven'), false);
});

test('lane params: bad states are dropped, states written in the chips order', () => {
  assert.deepEqual(parseLaneParams('?lstate=ready,bogus,done').states, ['ready']);
  assert.equal(laneParamsString({ states: ['in review', 'ready'] }), 'lstate=ready,in%20review');
});

test('withLaneParams replaces only the l parameters; the two families leave each other alone', () => {
  assert.equal(withLaneParams('?hproject=bakery&lq=old&tq=keep', { text: 'new', states: [], lane: '', model: '' }), '?hproject=bakery&tq=keep&lq=new');
  assert.equal(withLaneParams('?lq=old', DEFAULT_LANE_FILTER), '');
  const p = new URLSearchParams('?lq=a&lstate=ready&llane=x&lmodel=y&tq=b&tstate=done&where=oven');
  stripTicketParams(p);
  assert.equal(p.toString(), 'lq=a&lstate=ready&llane=x&lmodel=y&where=oven'); // Tickets' strip keeps the Lanes filter
  stripLaneParams(p);
  assert.equal(p.toString(), 'where=oven');
  assert.equal(hasTicketParams('?lq=a&llane=x'), false);
  assert.deepEqual(parseTicketParams('?lq=a&llane=x').lane, '');
});

test('routing: the l parameters stay on Home > Lanes and are dropped everywhere else', async () => {
  globalThis.window = { location: { pathname: '/dashboard/home/lanes', search: '?hproject=bakery&lq=oven&llane=frontend&tq=mixer' }, history: { replaceState() {}, pushState() {} }, addEventListener() {} };
  const { buildSearchForRoute } = await import('../../dashboard/js/routing.js');
  assert.equal(buildSearchForRoute({ tab: 'home', homeView: 'lanes', homeProject: 'bakery' }), '?hproject=bakery&lq=oven&llane=frontend');
  assert.equal(buildSearchForRoute({ tab: 'home', homeView: 'tickets', homeProject: 'bakery' }), '?hproject=bakery&tq=mixer');
  assert.equal(buildSearchForRoute({ tab: 'home', homeView: 'overview', homeProject: 'bakery' }), '?hproject=bakery');
  assert.equal(buildSearchForRoute({ tab: 'tasks' }), '');
  delete globalThis.window;
});

// ===== folds =====

test('the remembered fold map: everything open unless a section says false; bad text is all open', () => {
  const ids = ['foryou', 'ready', 'auto', 'lanes'];
  assert.deepEqual(parseFoldMap('{"ready":false,"auto":true,"x":false}', ids), { foryou: true, ready: false, auto: true, lanes: true });
  for (const bad of [null, '', 'nope', '[1]', '3']) assert.deepEqual(parseFoldMap(bad, ids), { foryou: true, ready: true, auto: true, lanes: true });
});
