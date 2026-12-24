// AGE430: the answer hold-with-undo store. A fake timer drives it; synthetic handles only.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { holdAnswer, undoAnswer, flushAnswers, pendingAnswer, pendingCount, setAnswerTimer, setAnswerErrorHandler, onPendingChange, registerCard, ANSWER_UNDO_MS, isUndoKey, commitAnswerNow, pendingEntries, justUndone } from '../../dashboard/js/answer-undo.js';

let clock;
beforeEach(() => {
  flushAnswers();
  clock = { now: 0, jobs: [], next: 1 };
  setAnswerTimer({
    setTimeout: (fn, ms) => { const id = clock.next++; clock.jobs.push({ id, at: clock.now + ms, fn }); return id; },
    clearTimeout: (id) => { clock.jobs = clock.jobs.filter(j => j.id !== id); },
  });
  setAnswerErrorHandler(() => {});
});
const advance = (ms) => {
  clock.now += ms;
  for (const j of clock.jobs.filter(x => x.at <= clock.now)) { clock.jobs = clock.jobs.filter(x => x !== j); j.fn(); }
};

test('nothing is committed before the window ends, then once', () => {
  let n = 0;
  holdAnswer({ handle: 'T1#1', label: 'A: Round', commit: () => n++ });
  assert.equal(pendingAnswer('T1#1').label, 'A: Round');
  advance(ANSWER_UNDO_MS - 1);
  assert.equal(n, 0);
  advance(1);
  assert.equal(n, 1);
  assert.equal(pendingAnswer('T1#1'), null);
  advance(ANSWER_UNDO_MS * 3);
  assert.equal(n, 1);
});

test('undo runs nothing and clears pending', () => {
  let n = 0;
  holdAnswer({ handle: 'T1#1', label: 'x', commit: () => n++ });
  assert.equal(undoAnswer('T1#1'), true);
  assert.equal(pendingAnswer('T1#1'), null);
  advance(ANSWER_UNDO_MS * 2);
  assert.equal(n, 0);
  assert.equal(undoAnswer(), false);
});

test('undo with no handle drops the most recent hold', () => {
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => {} });
  holdAnswer({ handle: 'T2#1', label: 'b', commit: () => {} });
  undoAnswer();
  assert.ok(pendingAnswer('T1#1'));
  assert.equal(pendingAnswer('T2#1'), null);
});

test('flushAnswers commits all pending now, in hold order', () => {
  const order = [];
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => order.push('a') });
  holdAnswer({ handle: 'T2#1', label: 'b', commit: () => order.push('b') });
  holdAnswer({ handle: 'T3#1', label: 'c', commit: () => order.push('c') });
  flushAnswers();
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.equal(pendingCount(), 0);
  advance(ANSWER_UNDO_MS);
  assert.deepEqual(order, ['a', 'b', 'c']);
});

test('a throwing commit does not stop the others and is reported', () => {
  const errors = [];
  setAnswerErrorHandler(e => errors.push(e.message));
  const order = [];
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => { throw new Error('boom'); } });
  holdAnswer({ handle: 'T2#1', label: 'b', commit: () => order.push('b') });
  flushAnswers();
  assert.deepEqual(order, ['b']);
  assert.deepEqual(errors, ['boom']);
  assert.equal(pendingCount(), 0);
});

test('holding on a ticket that already has a pending answer commits the earlier one first', () => {
  const order = [];
  holdAnswer({ handle: 'T1#1', label: 'a', ticketIds: ['T1'], commit: () => order.push('first') });
  holdAnswer({ handle: 'T9#1', label: 'other', ticketIds: ['T9'], commit: () => order.push('other') });
  holdAnswer({ handle: 'T1#2', label: 'b', ticketIds: ['T1'], commit: () => order.push('second') });
  assert.deepEqual(order, ['first']); // the unrelated one keeps waiting
  assert.ok(pendingAnswer('T9#1') && pendingAnswer('T1#2'));
  flushAnswers();
  assert.deepEqual(order, ['first', 'other', 'second']);
});

test('holding the same handle again commits the first hold', () => {
  const order = [];
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => order.push(1) });
  holdAnswer({ handle: 'T1#1', label: 'b', commit: () => order.push(2) });
  assert.deepEqual(order, [1]);
  assert.equal(pendingAnswer('T1#1').label, 'b');
});

test('listeners and registered cards hear every hold, undo and commit', () => {
  const seen = [];
  const off = onPendingChange(h => seen.push(h));
  let redraws = 0;
  registerCard('T1#1', { isConnected: true }, () => redraws++);
  registerCard('T1#1', { isConnected: false }, () => { throw new Error('a gone card must not redraw'); });
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => {} });
  undoAnswer('T1#1');
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => {} });
  advance(ANSWER_UNDO_MS);
  off();
  assert.equal(seen.length, 4);
  assert.equal(redraws, 4);
});

test('isUndoKey: Cmd/Ctrl+Z only while something is pending and not in a field', () => {
  const key = { key: 'z', metaKey: true, target: { tagName: 'DIV' } };
  assert.equal(isUndoKey(key), false); // nothing pending: the key belongs to others
  holdAnswer({ handle: 'T1#1', label: 'a', commit: () => {} });
  assert.equal(isUndoKey(key), true);
  assert.equal(isUndoKey({ ...key, metaKey: false, ctrlKey: true, key: 'Z' }), true);
  assert.equal(isUndoKey({ ...key, shiftKey: true }), false);
  assert.equal(isUndoKey({ ...key, target: { tagName: 'TEXTAREA' } }), false);
  assert.equal(isUndoKey({ ...key, target: { tagName: 'DIV', isContentEditable: true } }), false);
  assert.equal(isUndoKey({ key: 'z', target: { tagName: 'DIV' } }), false);
});

test('answers wait 10 s; close writes one now and leaves the others', () => {
  assert.equal(ANSWER_UNDO_MS, 10000);
  const done = [];
  holdAnswer({ handle: 'T1#1', label: 'a', ticketIds: ['T1'], commit: () => done.push('a') });
  holdAnswer({ handle: 'T2#1', label: 'b', ticketIds: ['T2'], commit: () => done.push('b') });
  assert.deepEqual(pendingEntries().map(e => e.label), ['a', 'b']);
  assert.equal(commitAnswerNow('T1#1'), true);
  assert.deepEqual(done, ['a']);
  assert.deepEqual(pendingEntries().map(e => e.label), ['b']);
  assert.equal(commitAnswerNow('T1#1'), false);
});

test('listeners are told why, and an undone card knows it is coming back', () => {
  const seen = [];
  const off = onPendingChange((h, why) => seen.push(why));
  holdAnswer({ handle: 'T3#1', label: 'a', commit: () => {} });
  assert.equal(justUndone('T3#1'), false);
  undoAnswer('T3#1');
  assert.equal(justUndone('T3#1'), true);
  holdAnswer({ handle: 'T3#1', label: 'a', commit: () => {} });
  commitAnswerNow('T3#1');
  off();
  assert.deepEqual(seen, ['held', 'undone', 'held', 'committed']);
});
