/**
 * cli/test/autorun-runs.test.js (AGE579): automatic runs that ended without changing anything. The fixtures have the shape of
 * real runs of 2026-12-23/24: FRO2601 on haiku shipped a PR once, then twice only wrote a decision.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autorunBlock, runIds } from '../../shared/autorun-runs.js';
import { renderHealth } from '../../dashboard/js/metrics-health-view.js';
import { healthBlock } from '../../shared/health-metrics.js';

const T0 = Date.parse('2026-12-24T03:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const run = (over = {}) => ({ sessionId: 's', title: 'autorun FRO2601 FRO2602', batch: ['FRO2601', 'FRO2602'], start: at(0), end: at(1), activeMin: 0.5, prs: [], repoWrites: 0, toolCallsTotal: 4, costUSD: 0.02, byModel: { 'claude-haiku-5-5': { costUSD: 0.02 } }, ...over });
const tickets = (over = {}) => new Map([
  ['FRO2601', { id: 'FRO2601', type: 'epic', history: [] }],
  ['FRO2602', { id: 'FRO2602', parentId: 'FRO2601', history: [], decisions: [{ at: at(0.5), text: 'auto run: not possible' }], ...over }],
]);
const block = (sessions, byId = tickets(), nowMs = T0 + 600 * 60000) => autorunBlock({ sessions, byId, nowMs });
const moved = (min, to) => ({ history: [{ at: at(min), event: 'moved', from: 'todo', to }] });

test('a run that only wrote a decision changed nothing; twice on one epic is a repeat', () => {
  const b = block([run(), run({ sessionId: 's2', start: at(90), end: at(91) })]);
  assert.deepEqual([b.n, b.unchanged, b.noTools, b.costUSD], [2, 2, 0, 0.04]);
  assert.deepEqual(b.repeats, [{ epic: 'FRO2601', runs: 2 }]);
  assert.equal(b.recent[0].session, 's2');
  assert.equal(b.recent[0].model, 'claude-haiku-5-5');
});

test('a short run that did something is not counted', () => {
  const did = {
    'closed its ticket': [run(), tickets(moved(0.5, 'done'))],
    'sent it to review just after its last line': [run(), tickets(moved(3, 'review'))],
    'asked Tal': [run(), tickets({ asks: [{ at: at(0.5), text: 'A or B?' }] })],
    'opened a pull request': [run({ prs: ['o/r#1'] })],
    'pushed': [run({ repoWrites: 1 })],
  };
  for (const [why, [s, byId]] of Object.entries(did)) assert.deepEqual([block([s], byId).n, block([s], byId).unchanged], [1, 0], why);
  const filed = tickets(); filed.set('FRO9', { id: 'FRO9', parentId: 'FRO2602', history: [{ at: at(0.5), event: 'created' }] });
  assert.equal(block([run()], filed).unchanged, 0, 'filed a ticket under the epic');
});

test('a change before or after the run, or a move to in progress, is not the run\'s change', () => {
  for (const h of [moved(-60, 'done'), moved(60, 'done'), moved(0.5, 'in-progress')]) assert.equal(block([run()], tickets(h)).unchanged, 1);
});

test('only ended epic runs count; a title Claude shortened still finds the epic\'s tickets', () => {
  assert.deepEqual(runIds({ title: 'autorun FRO2601' }), ['FRO2601']);
  assert.deepEqual(runIds({ title: '⚫ autorun FRO2601' }), ['FRO2601']); // the dispatcher's colour dot (AGE619)
  for (const title of ['autorun notes AGE54 2026-12-24', 'autorun triage ci-app-build', 'Autorun gate skipping runs', 'FRO1 - x', null]) assert.deepEqual(runIds({ title }), []);
  assert.equal(block([run({ title: 'autorun FRO2601', batch: undefined })], tickets(moved(0.5, 'done'))).unchanged, 0);
  assert.equal(block([run()], tickets(), T0 + 60 * 60000).n, 0, 'quiet for under 2 hours: may still be live');
});

test('a run that never ran a tool is named as never got going', () => {
  assert.equal(block([run({ toolCallsTotal: 0, costUSD: null, byModel: {} })]).noTools, 1);
});

test('the Session health section shows the figure and the runs, and copes with an older server', () => {
  const h = {
    el: (t, c, text) => ({ out: [text], appendChild(x) { this.out.push(x); } }),
    section: (id, t) => h.el('s', '', t), tile: (...a) => a, table: (...a) => a, empty: (t) => t, card: (...a) => a,
  };
  const flat = (x) => JSON.stringify(x);
  const base = healthBlock([run()], T0 - 86400000, T0 + 86400000);
  // charts need a DOM: leave the weekly rows out
  const doc = { health: { ...base, byWeek: [], unknown: { ...base.unknown, total: 0 } } };
  const text = flat(renderHealth({ health: { ...doc.health, autorun: block([run()]) } }, h));
  assert.match(text, /"Runs that changed nothing","1","of 1 automatic runs · \$0\.02"/);
  assert.match(text, /FRO2601 FRO2602","haiku-5-5"/);
  assert.doesNotMatch(flat(renderHealth(doc, h)), /changed nothing/);
});
