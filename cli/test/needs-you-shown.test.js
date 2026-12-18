/**
 * PRO159, bug kind same-number-two-sources: the "Needs you" number counts exactly the tickets whose cards show,
 * on Home's Overview and in the For you list with 'Hide finished' on. One synthetic doc with every review state.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRunPlan } from '../../shared/run-plan.js';
import { hiddenAsFinished } from '../../shared/review.js';
import { groupAsks, openAsks } from '../../shared/asks.js';
import { openInterpretations } from '../../shared/interpretations.js';
import { needsYou } from '../../shared/home-needs-you.js';
import { overviewModel } from '../../shared/home-overview.js';
import { ticketRows } from '../../shared/home-ticket-rows.js';
import { openCheckTickets, checksPageItems } from '../../shared/open-checks.js';

const AT = '2026-03-01T09:00:00Z';
const note = { n: 1, at: AT, text: 'Smaller font', kind: 'fix', state: 'new' };
const review = (id, extra = {}) => ({ id, type: 'epic', title: `Shelf ${id}`, checks: [{ text: 'looks right', checked: true }], result: { at: AT, shipped: ['Done'] }, ...extra });

function doc() {
  return { meta: {}, sections: [{ id: 'review', tasks: [
    review('PARTIAL', { checks: [{ text: 'a', checked: true }, { text: 'b', checked: false }] }),
    review('NOTES', { reviewNotes: [note] }),
    review('JUDGE', { result: { at: AT, unverified: ['CHILD1: needs-tal: taste: is the blue right?'] } }),
    review('ASK', { asks: [{ n: 1, state: 'open', text: 'Round or square?', at: AT }] }),
    review('READING', { description: 'Interpretation: the shelf is the top one' }),
    review('SUBTASK', { subtasks: [{ text: 'sweep', checked: false }] }),
    review('NOCHECKS', { checks: [] }),
  ] }] };
}

const sorted = set => [...new Set(set)].sort();
const NEEDS = ['ASK', 'JUDGE', 'NOCHECKS', 'PARTIAL', 'READING'];

test('Needs you counts the tickets that need Tal, in every review state', () => {
  assert.deepEqual(sorted(needsYou(doc()).ids), NEEDS);
});

test('the Overview cards are the counted tickets', () => {
  const d = doc();
  const m = overviewModel(d, null, new Map(), null, Date.parse(AT), { rows: 100 }).needsYou;
  assert.deepEqual(sorted(m.items.map(i => i.id)), sorted(needsYou(d).ids));
  assert.equal(m.count, NEEDS.length);
  assert.equal(m.items.find(i => i.id === 'JUDGE').line, '1 line only you can judge');
});

test('the For you cards with Hide finished on are the counted tickets', () => {
  const d = doc();
  const plan = computeRunPlan(d);
  const shown = [
    ...plan.review.filter(r => !hiddenAsFinished(r)).map(r => r.id),
    ...(plan.openChecks || []).map(r => r.id),
    ...groupAsks(openAsks(d)).flatMap(c => c.ids || [c.id]),
    ...openInterpretations(d).map(i => i.id),
  ];
  assert.deepEqual(sorted(shown), sorted(needsYou(d).ids));
});

test('a finished ticket says what it waits for, in Tickets and on the Checks tab', () => {
  const d = doc();
  const why = new Map(ticketRows(d, null, {}, null).map(r => [r.id, r.stateWhy]));
  const chip = new Map(openCheckTickets(d, { hideAllTicked: false, now: AT }).map(r => [r.id, r.waits]));
  assert.equal(why.get('NOTES'), 'Waiting for the notes run');
  assert.equal(chip.get('NOTES'), 'Waiting for the notes run');
  assert.equal(why.get('SUBTASK'), 'Waiting on open subtasks');
  assert.equal(chip.get('SUBTASK'), 'Waiting on open subtasks');
  assert.equal(why.get('JUDGE'), 'Shipped; waiting for your look');
  assert.equal(chip.get('JUDGE'), undefined); // not finished, so no chip
  assert.equal(chip.get('ASK'), '');
  assert.equal(chip.get('READING'), '');
  // The Checks tab hides what is finished and keeps the line only Tal can judge.
  const listed = openCheckTickets(d).map(r => r.id);
  assert.ok(listed.includes('JUDGE') && !listed.includes('NOTES'));
});

test('AGE489: every id Needs you counts is on the Checks page', () => {
  const d = doc();
  const on = new Set(checksPageItems(d, { now: AT }).flatMap(i => i.ids));
  for (const id of needsYou(d).ids) assert.ok(on.has(id), `${id} missing from the Checks page`);
});
