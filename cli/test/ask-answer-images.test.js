/**
 * cli/test/ask-answer-images.test.js
 * PRO218: an answer can carry images (stored attachment paths): they stay on the ask, land in the ticket's notes,
 * ride along on the review note an answer on a done ticket becomes, are validated, and reopening clears them (synthetic data only).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addAsk, resolveAsk, reopenAsk, resolvedTaskAsks, cleanAsks, askErrors } from '../../shared/asks.js';

const AT = '2026-03-01T10:00:00.000Z';
const D = 'Open the Reverb panel on the master bus and compare the setting before and after; it decides the default.';
const IMG = 'T1/0123456789abcdef.png';

function ticket() {
  const t = { id: 'T1', taskId: 'T1', title: 'Reverb', checked: false, priority: 'medium', subtasks: [] };
  addAsk(t, { text: 'Keep the tail?', details: D, now: AT });
  return t;
}

test('an answer with images keeps them on the ask and adds a ticket note', () => {
  const t = ticket();
  resolveAsk(t, '1', { action: 'answer', reply: 'cut off, see picture', images: [IMG], now: AT, section: 'in-progress', isLive: () => true });
  assert.deepEqual(t.asks[0].answerImages, [IMG]);
  assert.equal(t.notes.length, 1);
  assert.deepEqual(t.notes[0].images, [IMG]);
  assert.match(t.notes[0].text, /Keep the tail\?/);
  assert.deepEqual(resolvedTaskAsks(t)[0].images, [IMG]);
  assert.deepEqual(askErrors(t, 'T1'), []);
  assert.deepEqual(cleanAsks(t).asks[0].answerImages, [IMG]);
});

test('an answer on a done ticket files a review note that carries the images', () => {
  const t = ticket();
  const out = resolveAsk(t, '1', { action: 'answer', reply: 'see picture', images: [IMG], now: AT, section: 'done' });
  assert.deepEqual(out.note.images, [IMG]);
  assert.deepEqual(t.reviewNotes[0].images, [IMG]);
});

test('no images, dismiss and park add no note', () => {
  const a = ticket();
  resolveAsk(a, '1', { action: 'answer', reply: 'yes', now: AT, section: 'todo' });
  assert.equal(a.notes, undefined);
  assert.equal(a.asks[0].answerImages, undefined);
  const b = ticket();
  resolveAsk(b, '1', { action: 'dismiss', images: [IMG], now: AT, section: 'todo' });
  assert.equal(b.notes, undefined);
});

test('a bad answerImages value fails validation; reopening clears the images', () => {
  const t = ticket();
  t.asks[0].answerImages = [''];
  assert.match(askErrors(t, 'T1').join(' '), /answerImages/);
  const u = ticket();
  resolveAsk(u, '1', { action: 'answer', reply: 'x', images: [IMG], now: AT, section: 'todo' });
  reopenAsk(u, '1');
  assert.equal(u.asks[0].answerImages, undefined);
});
