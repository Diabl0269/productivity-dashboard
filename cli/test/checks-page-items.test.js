/**
 * AGE489, bug kind same-number-two-sources: the Checks page lists everything "Needs you" counts (checks, questions,
 * merges, readings, picks), and the Lanes helpers (openCheckTickets) keep returning what they did.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checksPageItems, checksPageCount, openCheckTickets } from '../../shared/open-checks.js';
import { reviewQueue, checksOnOpenWork } from '../../shared/review.js';
import { applyControls } from '../../dashboard/js/checks-controls.js';
import { needsYou } from '../../shared/home-needs-you.js';

const AT = '2026-03-01T09:00:00Z';
const NOW = '2026-03-02T09:00:00Z';
const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
const review = (id, extra = {}) => ({ id, type: 'task', title: `Ticket ${id}`, description: PLAIN, subtasks: [], checks: [{ text: 'looks right', checked: true }], result: { at: AT, shipped: ['Done'] }, ...extra });
const ask = (text, extra = {}) => ({ n: 1, state: 'open', text, at: AT, options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }], ...extra });

function doc() {
  return { meta: { dailyPlan: { taskIds: ['EP1'], carriedIds: [] } }, sections: [
    { id: 'review', tasks: [
      review('OPEN1', { checks: [{ text: 'a', checked: true, addedAt: AT }, { text: 'b', checked: false, addedAt: AT, image: 'x.png' }] }),
      review('ZERO1', { checks: [] }),
      review('ZASK1', { checks: [], asks: [ask('Which shelf?')] }),
      review('ASKA', { asks: [ask('Keep the old stand?', { media: { board: 'https://claude.ai/artifact/b' } })] }),
      review('ASKB', { asks: [ask('Keep the old stand?', { media: { board: 'https://claude.ai/artifact/b' } })] }),
      review('MERGE1', { asks: [{ n: 1, state: 'open', text: 'Merge it?', at: AT, mergePr: 'https://github.com/example/repo/pull/7' }] }),
      review('READ1', { description: `${PLAIN}\nInterpretation: the shelf is the top one` }),
      review('FIN1', { checks: [{ text: 'ok', checked: true }] }),
    ] },
    { id: 'in-progress', tasks: [
      { id: 'EP1', type: 'epic', title: 'Epic EP1', lane: 'a', description: PLAIN, subtasks: [] },
      { id: 'PK1', type: 'task', parentId: 'EP1', title: 'Co-task: pick the look', description: PLAIN, subtasks: [], links: [{ label: 'Design canvas', url: 'https://claude.ai/artifact/x' }] },
    ] },
  ] };
}

const idsOf = items => new Set(items.flatMap(i => i.ids));

test('every id Needs you counts is on the Checks page', () => {
  const d = doc();
  const on = idsOf(checksPageItems(d, { now: NOW }));
  for (const id of needsYou(d).ids) assert.ok(on.has(id), `${id} is counted by Needs you but missing from Checks`);
});

test('keys are unique and every item carries the shared fields', () => {
  const items = checksPageItems(doc(), { now: NOW });
  assert.equal(new Set(items.map(i => i.key)).size, items.length);
  for (const i of items) for (const f of ['key', 'type', 'id', 'ids', 'title', 'enteredAt', 'kind', 'minutes']) assert.ok(f in i, `${i.key} lacks ${f}`);
});

test('types and kinds', () => {
  const by = new Map(checksPageItems(doc(), { now: NOW }).map(i => [i.key, i]));
  const kindOf = k => [by.get(k)?.type, by.get(k)?.kind];
  assert.deepEqual(kindOf('OPEN1'), ['check', 'look']);
  assert.deepEqual(kindOf('ZERO1'), ['check', 'look']);
  assert.equal(by.get('ZERO1').minutes, 1);
  assert.ok(by.has('ZASK1')); // still a check row too (zero checks, so a review row)
  const asks = [...by.values()].filter(i => i.type === 'ask');
  const grouped = asks.find(i => i.ids.includes('ASKA'));
  assert.deepEqual(grouped.ids.sort(), ['ASKA', 'ASKB']);
  assert.equal(grouped.kind, 'question'); // a board to read: not a bare pick
  assert.equal(asks.find(i => i.ids.includes('ZASK1')).kind, 'pick'); // only options
  assert.match(grouped.key, /^ask:ASKA#.*\+ASKB#/);
  assert.equal(asks.find(i => i.ids.includes('MERGE1')).kind, 'merge');
  assert.deepEqual(kindOf('interp:READ1#I1'), ['interp', 'reading']);
  assert.deepEqual(kindOf('pick:PK1'), ['pick', 'pick']);
  assert.equal(by.get('pick:PK1').pick.canvas.url, 'https://claude.ai/artifact/x');
});

test('finished tickets are hidden by default and listed with the switch off', () => {
  assert.ok(!idsOf(checksPageItems(doc(), { now: NOW })).has('FIN1'));
  const shown = checksPageItems(doc(), { hideAllTicked: false, now: NOW }).find(i => i.id === 'FIN1');
  assert.ok(shown?.finished);
});

test('oldest first, no date last; counts split decisions from open checks', () => {
  const items = checksPageItems(doc(), { now: NOW });
  const dated = items.filter(i => i.enteredAt).map(i => i.enteredAt);
  assert.deepEqual(dated, [...dated].sort());
  assert.equal(items.at(-1).enteredAt, '');
  const c = checksPageCount(items);
  assert.equal(c.items, items.length);
  assert.equal(c.decisions, items.filter(i => i.type !== 'check').length);
  assert.ok(c.open >= 1);
});

test('Lanes helpers are unchanged: openCheckTickets lists check tickets only', () => {
  const ids = openCheckTickets(doc(), { now: NOW }).map(r => r.id);
  assert.deepEqual(ids, ['OPEN1']);
});

// PRO227: Fully done vs In progress goes by the row's epic, not by `epicOpen` (which looks only at the parent).
const open = (id, extra = {}) => ({ id, type: 'task', title: id, description: PLAIN, subtasks: [], checks: [{ text: 'c', checked: false, addedAt: AT }], ...extra });
function areaDoc() {
  return { meta: {}, sections: [
    { id: 'review', tasks: [open('SOLOR'), open('EPR', { type: 'epic' }), review('ZERO2', { checks: [] })] },
    { id: 'in-progress', tasks: [
      open('EPO', { type: 'epic' }), open('KID', { parentId: 'EPO' }), open('MID', { parentId: 'EPO', checks: [] }), open('DEEP', { parentId: 'MID' }),
      open('SOLOP'), open('KIDR', { parentId: 'EPR' }),
    ] },
  ] };
}

test('a row is fully done when its epic (or itself, outside an epic) is in review or done', () => {
  const by = Object.fromEntries(checksPageItems(areaDoc(), { now: NOW }).map(i => [i.id, i.fullyDone]));
  assert.deepEqual(by, { SOLOR: true, EPR: true, ZERO2: true, EPO: false, KID: false, DEEP: false, SOLOP: false, KIDR: true });
});

test('a child in review under an open epic counts with its epic', () => {
  const d = { meta: {}, sections: [{ id: 'review', tasks: [open('KID', { parentId: 'EPO' })] }, { id: 'in-progress', tasks: [open('EPO', { type: 'epic' })] }] };
  assert.equal(checksPageItems(d, { now: NOW }).find(i => i.id === 'KID').fullyDone, false);
});

test('Checks and Lanes split the same tickets', () => {
  const d = areaDoc();
  d.sections[1].tasks = d.sections[1].tasks.filter(t => t.id !== 'KIDR');
  const rows = openCheckTickets(d, { now: NOW });
  const ids = list => list.map(r => r.id).filter(id => rows.some(x => x.id === id)).sort();
  assert.deepEqual(ids(rows.filter(r => r.fullyDone)), ids(reviewQueue(d)));
  assert.deepEqual(ids(rows.filter(r => !r.fullyDone)), ids(checksOnOpenWork(d).filter(r => !reviewQueue(d).some(x => x.id === r.id))));
});

test('drawn order: decisions, then fully done, then in progress, with Group on and off', () => {
  const rows = checksPageItems(doc(), { now: NOW });
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  try {
    for (const group of ['effort', 'none']) {
      store.set('checks.group', group);
      const shown = applyControls(rows, () => ({}));
      assert.deepEqual(shown.sections.map(s => s.label), ['Decisions: answer in place', 'Fully done']);
      const rank = r => (r.type !== 'check' ? 0 : r.fullyDone ? 1 : 2);
      assert.deepEqual(shown.rows.map(rank), shown.rows.map(rank).sort());
      assert.equal(shown.rows.length, rows.length);
    }
    store.set('checks.area', 'done');
    assert.ok(applyControls(rows, () => ({})).rows.every(r => r.type === 'check' && r.fullyDone));
    store.set('checks.area', 'partial'); // nothing is in progress here: a stale choice must not hide everything
    assert.equal(applyControls(rows, () => ({})).rows.length, rows.length);
  } finally { delete globalThis.localStorage; }
});
