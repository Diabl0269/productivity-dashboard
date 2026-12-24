// AGE472: what kind of check a ticket's checks are and how long they take (shared/check-effort.js), and the
// kind / minutes / epicOpen fields of the Checks rows (shared/open-checks.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOfCheck, kindOfLine, ticketEffort, effortText, sortRows, groupByKind, groupByEffort, kindCounts, filterByKind, daysWaited, CHECK_KINDS, DECISION_KINDS, EFFORT_FILTERS, WAITED_FILTERS } from '../../shared/check-effort.js';
import { openCheckTickets } from '../../shared/open-checks.js';

test('kindOfCheck: each branch, first match wins', () => {
  assert.equal(kindOfCheck({ text: 'x', heldPr: { pr: 'https://github.com/a/b/pull/1', branch: '' }, audio: 'a.wav' }), 'waiting');
  assert.equal(kindOfCheck({ text: 'Plug in the hardware controller', video: 'v.mp4' }), 'person');
  assert.equal(kindOfCheck({ text: 'x', noProject: 'needs a sign-in to the console' }), 'person');
  assert.equal(kindOfCheck({ text: 'x', noVideo: 'physical device' }), 'person');
  assert.equal(kindOfCheck({ text: 'Listen', audio: 'a.wav' }), 'listen');
  assert.equal(kindOfCheck({ text: 'Compare', clips: [{}] }), 'listen');
  assert.equal(kindOfCheck({ text: 'Watch', video: 'v.mp4' }), 'look');
  assert.equal(kindOfCheck({ text: 'See', image: 'i.png' }), 'look');
  assert.equal(kindOfCheck({ text: 'Open it', project: 'P' }), 'try');
  assert.equal(kindOfCheck({ text: 'Nothing attached' }), 'try');
  assert.equal(kindOfCheck({ text: 'a hardwarebased thing', image: 'i.png' }), 'look'); // whole words only
});

test('kindOfLine: hardware, outside and consent are in person; taste and the rest a look', () => {
  for (const t of ['hardware', 'outside', 'consent']) assert.equal(kindOfLine({ text: `${t}: do it` }), 'person');
  assert.equal(kindOfLine({ text: 'taste: is it nice' }), 'look');
  assert.equal(kindOfLine({ text: 'something else' }), 'look');
});

test('ticketEffort: heaviest kind, summed minutes, waiting ignored', () => {
  assert.deepEqual(ticketEffort({ checks: [{ image: 'a' }, { audio: 'b' }], lines: [{ text: 'taste: x' }] }), { kind: 'listen', minutes: 1 + 3 + 1 });
  assert.deepEqual(ticketEffort({ checks: [{ project: 'P' }], lines: [{ text: 'hardware: y' }] }), { kind: 'person', minutes: 15 });
  assert.deepEqual(ticketEffort({ checks: [{ heldPr: { pr: 'u', branch: '' } }, { audio: 'b' }] }), { kind: 'listen', minutes: 3 });
  assert.deepEqual(ticketEffort({ checks: [{ heldPr: { pr: 'u', branch: '' } }] }), { kind: 'waiting', minutes: 0 });
  assert.deepEqual(ticketEffort({}), { kind: 'waiting', minutes: 0 });
  assert.deepEqual(ticketEffort({ checks: [{ audio: 'b' }], finished: true }), { kind: 'waiting', minutes: 0 });
});

test('effortText', () => {
  assert.equal(effortText(5), '~5 min');
  assert.equal(effortText(0), '–');
});

const R = (id, kind, minutes, enteredAt) => ({ id, kind, minutes, enteredAt });
const rows = [R('W', 'waiting', 0, '2026-11-01'), R('B', 'listen', 3, '2026-11-03'), R('A', 'listen', 3, '2026-11-03'), R('C', 'look', 1, '2026-11-05'), R('D', 'person', 10, '2026-11-02')];

test('sortRows: shortest, oldest, newest; unknown is shortest; input untouched', () => {
  const ids = s => sortRows(rows, s).map(r => r.id).join('');
  assert.equal(ids('shortest'), 'CABDW');
  assert.equal(ids('oldest'), 'WDABC');
  assert.equal(ids('newest'), 'CABDW');
  assert.equal(ids('nonsense'), 'CABDW');
  assert.equal(rows[0].id, 'W');
});

test('groupByKind, kindCounts, filterByKind', () => {
  assert.deepEqual(groupByKind(rows).map(g => [g.kind, g.label, g.rows.length]), [['look', CHECK_KINDS[0].group, 1], ['listen', 'Listen', 2], ['person', 'In person: hardware, sign-in, a pick', 1], ['waiting', 'Waiting on a merge', 1]]);
  assert.deepEqual(kindCounts(rows), [{ slug: 'look', label: 'Look', count: 1 }, { slug: 'listen', label: 'Listen', count: 2 }, { slug: 'person', label: 'In person', count: 1 }, { slug: 'waiting', label: 'Waiting', count: 1 }]);
  assert.equal(filterByKind(rows, 'listen').length, 2);
  assert.equal(filterByKind(rows, '').length, 5);
  assert.equal(filterByKind(rows, 'all').length, 5);
});

test('openCheckTickets rows carry kind, minutes and epicOpen', () => {
  const t = (id, over) => ({ id, title: id, type: 'task', checks: [{ text: 'x', checked: false, addedAt: '2026-11-10T10:00:00Z', audio: 'a.wav' }], ...over });
  const doc = { sections: [
    { id: 'in-progress', tasks: [{ id: 'E1', title: 'E1', type: 'epic' }, t('K1', { parentId: 'E1' })] },
    { id: 'review', tasks: [{ id: 'E2', title: 'E2', type: 'epic' }, t('K2', { parentId: 'E2' }), t('K3')] },
  ] };
  const by = Object.fromEntries(openCheckTickets(doc).map(r => [r.id, r]));
  assert.equal(by.K1.epicOpen, true);
  assert.equal(by.K2.epicOpen, false);
  assert.equal(by.K3.epicOpen, false);
  assert.deepEqual([by.K1.kind, by.K1.minutes], ['listen', 3]);
});

test('AGE489, AGE584: Group by Type gives every kind its own group, decision kinds first', () => {
  const mixed = [{ kind: 'look', minutes: 1 }, { kind: 'pick', minutes: 3 }, { kind: 'question', minutes: 1 }, { kind: 'merge', minutes: 2 }, { kind: 'reading', minutes: 1 }];
  assert.deepEqual(groupByKind(mixed).map(g => [g.kind, g.rows.length]), [['question', 1], ['merge', 1], ['reading', 1], ['pick', 1], ['look', 1]]);
  assert.deepEqual(kindCounts(mixed).map(c => c.slug), ['question', 'merge', 'reading', 'pick', 'look']);
  assert.deepEqual(DECISION_KINDS.map(k => [k.slug, k.minutes]), [['question', 1], ['merge', 2], ['reading', 1], ['pick', 3]]);
  assert.deepEqual(groupByKind(mixed.slice(0, 1)).map(g => g.kind), ['look']); // no decisions: no empty group
});

test('AGE584: Group by Effort goes by the summed minutes, so 5 looks are not "about 1 min"', () => {
  const rows = [1, 2, 3, 5, 6, 15, 16, 0].map(minutes => ({ kind: minutes ? 'look' : 'waiting', minutes }));
  assert.deepEqual(groupByEffort(rows).map(g => [g.kind, g.rows.map(r => r.minutes)]), [['quick', [1, 2]], ['short', [3, 5]], ['medium', [6, 15]], ['long', [16]], ['none', [0]]]);
  assert.deepEqual(groupByEffort([]), []);
});

test('AGE584: the Effort filter leaves out a row with no estimate', () => {
  const keep = slug => [0, 1, 2, 3, 5, 6].filter(minutes => EFFORT_FILTERS.find(f => f.slug === slug).has({ minutes }));
  assert.deepEqual([keep('max2'), keep('max5'), keep('over5')], [[1, 2], [1, 2, 3, 5], [6]]);
});

test('AGE584: the Waited filter counts whole days; a row with no date is in none', () => {
  const now = Date.parse('2026-11-10T10:00:00Z');
  const at = enteredAt => ({ enteredAt });
  assert.deepEqual(['2026-11-10T09:00:00Z', '2026-11-09T10:00:00Z', '2026-11-03T09:00:00Z', '2026-11-11T10:00:00Z', ''].map(d => daysWaited(at(d), now)), [0, 1, 7, 0, null]);
  const keep = slug => ['2026-11-10T09:00:00Z', '2026-11-09T09:00:00Z', '2026-11-06T09:00:00Z', '2026-11-03T09:00:00Z', ''].filter(d => WAITED_FILTERS.find(f => f.slug === slug).has(at(d), now)).length;
  assert.deepEqual([keep('d1'), keep('d3'), keep('d7')], [3, 2, 1]);
});
