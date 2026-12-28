/**
 * PRO200: tickets closed lately travel as summaries. The readers of recent closures (Home's "Finished lately", the Checks
 * page's done rows, the lifecycle's Done stage) give the same answer from a document of full tickets and from its live
 * slice (summaries), and the summary carries the new fields only for a ticket closed inside the window.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveSlice } from '../../shared/tasks-slice.js';
import { summaryOf, shippedLine, doneAtOf, finishedMoveMs, checksEnteredAt, isStub } from '../../shared/ticket-summary.js';
import { openCheckTickets } from '../../shared/open-checks.js';
import { overviewModel } from '../../shared/home-overview.js';
import { normalizeHomeConfig } from '../../shared/home-config.js';
import { openEpicReadiness } from '../../shared/epic-ready.js';
import { lifecycleSnapshot } from '../../shared/lifecycle.js';

const NOW = Date.parse('2026-03-10T12:00:00Z');
const DAY = 86400e3;
const iso = ms => new Date(ms).toISOString();
const moved = (to, ago) => ({ event: 'moved', to, at: iso(NOW - ago * DAY) });
const tk = (id, over = {}) => ({ id, title: `Ticket ${id}`, type: 'task', created: '2026-01-01', updated: '2026-03-09', ...over });
const long = 'x'.repeat(400);

function docOf() {
  return {
    meta: {},
    sections: [
      { id: 'review', tasks: [] },
      { id: 'done', tasks: [
        tk('E9', { type: 'epic', history: [moved('done', 1)], result: { at: iso(NOW - DAY), shipped: ['Shelf is ready'] } }),
        tk('A1', { parentId: 'E9', history: [moved('review', 3), moved('done', 2)], result: { at: iso(NOW - 3 * DAY), shipped: [long, 'second'] },
          checks: [{ text: 'a', checked: true, addedAt: '2026-03-05T10:00:00Z' }, { text: 'b', checked: false, handedTo: 'claude', addedAt: '2026-03-04T10:00:00Z' }] }),
        tk('A2', { history: [moved('done', 4)], checks: [{ text: 'c', checked: false, addedAt: '2026-03-06T10:00:00Z' }] }),
        tk('A3', { history: [moved('done', 12)], checks: [{ text: 'c', checked: true }], result: { at: iso(NOW - 12 * DAY), shipped: ['old'] } }),
      ] },
      { id: 'archive', tasks: [
        tk('Z1', { history: [moved('done', 5)], result: { shipped: ['archived lately'] }, description: 'words' }),
        tk('Z2', { history: [moved('done', 40)], result: { shipped: ['archived long ago'] }, description: 'words' }),
      ] },
    ],
  };
}
const { config } = normalizeHomeConfig({ version: 1, groups: [] });
const slice = doc => liveSlice(doc, { now: NOW });
const byId = doc => Object.fromEntries(doc.sections.flatMap(s => s.tasks).map(t => [t.id, t]));

test('summary fields: shipped, doneAt, finishedMoveAt, enteredAt only inside the window; none on an archive preview', () => {
  const s = byId(slice(docOf()));
  assert.equal(isStub(s.A1), true);
  assert.equal(s.A1.summary.shipped.length, 200, 'the first shipped line, capped');
  assert.equal(shippedLine(s.A1), shippedLine(docOf().sections[1].tasks[1]));
  assert.equal(doneAtOf(s.A1), iso(NOW - 2 * DAY));
  assert.equal(finishedMoveMs(s.A1), NOW - 2 * DAY);
  assert.equal(checksEnteredAt(s.A1), '2026-03-04T10:00:00Z');
  assert.equal(s.A3.summary.shipped, undefined, 'closed 12 days ago: nothing extra');
  assert.equal(shippedLine(s.A3), '');
  assert.equal(s.Z1.summary.shipped, 'archived lately');
  assert.equal(s.Z1.summary.preview, undefined, 'archive stubs carry no description text');
  assert.equal(s.Z2.summary.shipped, undefined);
  assert.equal(summaryOf(docOf().sections[1].tasks[1], 'done', { now: NOW }).summary.preview, undefined, 'no description: no preview');
  assert.equal(summaryOf(tk('D', { description: 'words' }), 'done', { now: NOW }).summary.preview, 'words', 'a done card keeps its preview');
});

test('Home "Finished lately" is the same from summaries', () => {
  const model = doc => {
    const readiness = new Map(openEpicReadiness(doc).map(r => [r.id, r]));
    return overviewModel(doc, config, readiness, null, NOW, {}).finished;
  };
  const full = model(docOf());
  assert.ok(full.count >= 3);
  assert.deepEqual(model(slice(docOf())), full);
  const noEpic = docOf();
  noEpic.sections[1].tasks.shift();
  const rows = model(noEpic);
  assert.equal(rows.rowsAre, 'tickets');
  assert.deepEqual(model(slice(noEpic)), rows);
  assert.equal(rows.items.find(i => i.id === 'A1').line.length, 200, 'a long shipped line is capped, the same from both');
});

test('the Checks page rows are the same from summaries (done lately, all ticked or handed on)', () => {
  for (const hideAllTicked of [true, false]) {
    const opts = { hideAllTicked, now: iso(NOW) };
    const full = openCheckTickets(docOf(), opts);
    const fromSlice = openCheckTickets(slice(docOf()), opts);
    const shape = r => ({ ...r, result: r.result?.shipped?.[0]?.slice(0, 200) ?? null });
    assert.deepEqual(fromSlice.map(shape), full.map(shape), `hideAllTicked ${hideAllTicked}`);
  }
  const rows = openCheckTickets(slice(docOf()), { hideAllTicked: false, now: iso(NOW) });
  assert.deepEqual(rows.map(r => r.id).sort(), ['A1', 'A2']);
  assert.equal(rows.find(r => r.id === 'A1').finished, true);
  assert.equal(isStub(byId(slice(docOf())).A1), true, 'a finished row is drawn from a summary');
  assert.equal(isStub(byId(slice(docOf())).A2), false, 'a done ticket with a check to tick stays full');
});

test('PRO252: what an epic waits on is the same from summaries, through an archived ticket', () => {
  const doc = () => ({ meta: {}, sections: [
    { id: 'todo', tasks: [tk('E1', { type: 'epic', checks: [{ text: 'a', checked: true }] }), tk('G1', { type: 'subtask', parentId: 'MID' })] },
    { id: 'archive', tasks: [tk('MID', { parentId: 'E1', history: [moved('done', 40)], description: long })] },
  ] });
  assert.equal(isStub(byId(slice(doc())).MID), true);
  for (const d of [doc(), slice(doc())]) assert.equal(openCheckTickets(d, { hideAllTicked: false, now: iso(NOW) })[0].waits, 'Waits on G1');
});

test('the lifecycle Done stage is the same from summaries', () => {
  const snap = doc => lifecycleSnapshot(doc, null, { now: NOW }).done;
  const full = snap(docOf());
  assert.deepEqual(full.items.map(i => i.id).sort(), ['A1', 'A2', 'Z1']);
  assert.deepEqual(snap(slice(docOf())), full);
});
