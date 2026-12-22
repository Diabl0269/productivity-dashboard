/**
 * cli/test/ask-waiting-twin.test.js — PRO233 (kind repeated-or-unclear-check): a hand-set waiting-on line about a
 * pick another ticket already asks is one card, and one answer settles both. Synthetic data only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openAsks, groupAsks, answerAsk } from '../../shared/asks.js';

const BOARD = 'https://claude.ai/artifact/Synthetic1';
const pick = (id, extra = {}) => ({ id, title: id, asks: [{ n: 1, at: '2026-01-02T10:00:00.000Z', text: `Which layout for ${id}?`, state: 'open', options: [{ key: 'A', text: 'one' }, { key: 'B', text: 'two' }], media: { board: BOARD } }], waitingOn: `Tal: Which layout for ${id}?`, ...extra });
const waiter = (waitingOn) => ({ id: 'AB2', title: 'build', blockedBy: ['AB1'], waitingOn, updated: '2026-01-01' });
const docOf = (...tasks) => ({ sections: [{ id: 'todo', tasks }, { id: 'done', tasks: [] }] });

for (const line of [`Tal's pick on ${BOARD}`, "Tal's layout pick (AB1)"]) {
  for (const order of ['question first', 'waiting line first']) {
    test(`one card: ${line}, ${order}`, () => {
      const tasks = [pick('AB1'), waiter(line)];
      const cards = groupAsks(openAsks(docOf(...(order === 'question first' ? tasks : tasks.reverse()))));
      assert.equal(cards.length, 1);
      assert.equal(cards[0].id, 'AB1');
      assert.equal(cards[0].key, '1');
      assert.equal(cards[0].members[0].id, 'AB1');
      assert.deepEqual([...cards[0].ids].sort(), ['AB1', 'AB2']);
      assert.equal(cards[0].options.length, 2);
    });
  }
}

test('one free-text answer clears both tickets and files one follow-up', () => {
  const a = pick('AB1'); const b = waiter(`Tal's pick on ${BOARD}`);
  const doc = docOf(a, b);
  let n = 8;
  const out = answerAsk(doc, 'AB2', 'W', { action: 'answer', reply: 'the second, but closer to the app', isLive: () => false, newId: () => `AB${++n}` });
  assert.equal(out.resolved.length, 2);
  assert.equal(out.resolved.filter(r => r.note).length, 1);
  assert.equal(a.waitingOn, undefined);
  assert.equal(b.waitingOn, undefined);
  assert.equal(openAsks(doc).length, 0);
});

test('two real questions on one board stay two cards; the waiting line joins one', () => {
  const cards = groupAsks(openAsks(docOf(pick('AB1'), pick('AB3'), waiter(`Tal's pick on ${BOARD}`))));
  assert.equal(cards.length, 2);
});

test('an unrelated waiting line stays its own card', () => {
  assert.equal(groupAsks(openAsks(docOf(pick('AB1'), waiter('Tal: plug in the keyboard after AB1')))).length, 2);
});
