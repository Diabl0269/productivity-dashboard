// PRO236: a marketing short's checks and questions are found under one Short chip on the Checks page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isShortTicket, isShortSoundAsk, ticketEffort, filterByKind, kindCounts, groupByKind } from '../../shared/check-effort.js';
import { checksPageItems } from '../../shared/open-checks.js';
import { rollUpIntoEpic } from '../../shared/review.js';
import { applyControls } from '../../dashboard/js/checks-controls.js';

const AT = '2026-03-01T09:00:00Z';
const NOW = '2026-03-02T09:00:00Z';
const ticket = (id, title, extra = {}) => ({ id, type: 'task', project: 'marketing', title, description: 'd', subtasks: [], ...extra });
const epic = (id, extra = {}) => ticket(id, `Feature content ${id}`, { type: 'epic', ...extra });
const soundAsk = { n: 1, state: 'open', text: 'Marketing: sound for Noise chords: approve?', at: AT, options: [{ key: 'A', text: 'approve' }, { key: 'B', text: 'change' }], media: { audio: 'm/a.wav' } };
const docOf = (...tasks) => ({ meta: {}, sections: [{ id: 'in-progress', tasks }] });
const byId = doc => new Map(checksPageItems(doc, { now: NOW }).map(i => [i.id, i]));

test('isShortTicket: marketing "Short ..." titles only', () => {
  for (const t of ['Short: Turn a marimba into a bell', 'Short 19: This noise plays chords', 'Short 16 talking bass']) assert.ok(isShortTicket(ticket('S1', t)), t);
  for (const t of ['Review: Short 19', 'Co-task: Short 14 recording', 'Shorts pipeline: playbook', 'Short sounds are not labelled']) assert.ok(!isShortTicket(ticket('S1', t)), t);
  assert.ok(!isShortTicket(ticket('S1', 'Short: x', { project: 'frontend' })));
  assert.ok(!isShortTicket(ticket('S1', 'Short: x', { type: 'epic' })));
});

test('ticketEffort: short wins over look, listen and try; person and waiting stay', () => {
  for (const check of [{ image: 'a.png' }, { audio: 'a.wav' }, { project: 'P' }]) assert.equal(ticketEffort({ checks: [check], short: true }).kind, 'short');
  assert.deepEqual(ticketEffort({ checks: [{ audio: 'a.wav' }], short: true }), { kind: 'short', minutes: 3, short: true });
  assert.deepEqual(ticketEffort({ checks: [{ text: 'on the hardware' }], short: true }), { kind: 'person', minutes: 10, short: true });
  assert.deepEqual(ticketEffort({ checks: [{ heldPr: { pr: 'u' } }], short: true }), { kind: 'waiting', minutes: 0 });
  assert.deepEqual(ticketEffort({ checks: [{ audio: 'a' }], finished: true, short: true }), { kind: 'waiting', minutes: 0 });
});

test("a short's sound and video checks reach its epic's row through the roll-up, which is then Short", () => {
  for (const [check, minutes] of [[{ text: 'listen for the groove', audio: 'm/a.wav' }, 3], [{ text: 'watch it', video: 'm/a.mp4' }, 1]]) {
    const short = ticket('MAR5', 'Short 19: This noise plays chords', { parentId: 'MAR1' });
    const doc = docOf(epic('MAR1'), short);
    rollUpIntoEpic(doc, short, [check], { now: AT });
    const row = byId(doc).get('MAR1');
    assert.deepEqual([row.kind, row.minutes, row.short], ['short', minutes, true]);
  }
});

test("an epic is not Short once the short's check is ticked, or for another child's check", () => {
  const doc = docOf(
    epic('MAR1', { checks: [{ text: 'MAR5: watch', checked: true }, { text: 'MAR6: open the reel', checked: false, addedAt: AT }] }),
    ticket('MAR5', 'Short: one', { parentId: 'MAR1' }),
    ticket('MAR6', 'Co-task: pin a comment', { parentId: 'MAR1' }),
  );
  const row = byId(doc).get('MAR1');
  assert.equal(row.kind, 'try');
  assert.equal(row.short, undefined);
});

test('a closed short sent as a summary (the live page) is still recognised', () => {
  const doc = docOf(epic('MAR1', { checks: [{ text: 'MAR5: watch', checked: false, addedAt: AT, video: 'm/a.mp4' }] }));
  doc.sections.push({ id: 'done', tasks: [{ id: 'MAR5', stub: true, type: 'task', project: 'marketing', title: 'Short: one', parentId: 'MAR1', summary: {} }] });
  assert.equal(byId(doc).get('MAR1').kind, 'short');
});

test('a sound approval question stays a decision and is listed by the Short filter, even alone', () => {
  const doc = docOf(
    ticket('MAR5', 'Short: Noise chords', { asks: [soundAsk] }),
    ticket('MAR7', 'Something else', { asks: [{ ...soundAsk, text: 'Refresh the token now?' }] }),
  );
  const rows = checksPageItems(doc, { now: NOW });
  const ask = rows.find(r => r.id === 'MAR5');
  assert.deepEqual([ask.kind, ask.short], ['question', true]);
  assert.deepEqual(filterByKind(rows, 'short').map(r => r.id), ['MAR5']);
  assert.equal(kindCounts(rows).find(c => c.slug === 'short').count, 1);
  assert.equal(groupByKind(rows)[0].rows.length, 2, 'both stay under Decisions');

  const stored = new Map([['checks.kind', 'short']]);
  globalThis.localStorage = { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
  try {
    assert.deepEqual(applyControls(rows, () => ({})).rows.map(r => r.id), ['MAR5'], 'the saved Short filter is not reset');
  } finally {
    delete globalThis.localStorage;
  }
});

test('the sound question is recognised by its text on a ticket that is not a short', () => {
  assert.ok(isShortSoundAsk(soundAsk.text));
  assert.ok(isShortSoundAsk('Marketing: new sound for X: approve?'));
  assert.ok(isShortSoundAsk('Marketing: wilder ending for X: approve the sound?'));
  assert.ok(!isShortSoundAsk('Marketing: next short is X. Go?'));
  assert.equal(checksPageItems(docOf(ticket('MAR9', 'Sound gate', { asks: [soundAsk] })), { now: NOW })[0].short, true);
});
