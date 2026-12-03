/** The Notes tab's source filter (PRO145): shared/home-note-sources.js. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_SOURCES, noteSource, sourceId, countSources, filterBySource } from '../../shared/home-note-sources.js';
import { addReviewNote, addFreeNote, freeNotes } from '../../shared/review-notes.js';

const doc = { meta: {} };
const task = { id: 'BAK1' };
addFreeNote(doc, { text: 'Try a rye special', project: 'bakery' });
addReviewNote(task, { text: 'Font is small', check: 'Print a receipt' });
addReviewNote(task, { text: 'Add a tip line' });
addReviewNote(task, { text: 'Wrong aisle', area: 'counter' }); // an area is where it files, not a source
const items = [
  ...freeNotes(doc).map(note => ({ note })),
  ...task.reviewNotes.map(note => ({ note, ticketId: task.id })),
];

test('noteSource: free, on a check, other ticket notes', () => {
  assert.deepEqual(items.map(noteSource), ['mine', 'checks', 'tickets', 'tickets']);
});

test('counts add up to All and each filter shows only its own', () => {
  assert.deepEqual(countSources(items), { all: 4, mine: 1, checks: 1, tickets: 2 });
  assert.deepEqual(filterBySource(items, 'mine').map(i => i.note.text), ['Try a rye special']);
  assert.deepEqual(filterBySource(items, 'checks').map(i => i.note.text), ['Font is small']);
  assert.equal(filterBySource(items, 'all').length, 4);
});

test('an unknown stored source shows everything, and every empty text names its filter', () => {
  assert.equal(sourceId('lanes'), 'all');
  assert.equal(filterBySource(items, null).length, 4);
  for (const s of NOTE_SOURCES.slice(1)) assert.match(s.empty.toLowerCase(), new RegExp(s.id === 'mine' ? 'written by me' : s.id));
});
