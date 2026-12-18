/**
 * AGE489, bug kind same-number-two-sources: the Checks page lists everything "Needs you" counts (checks, questions,
 * merges, readings, picks), and the Lanes helpers (openCheckTickets) keep returning what they did.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checksPageItems, checksPageCount, openCheckTickets } from '../../shared/open-checks.js';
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
