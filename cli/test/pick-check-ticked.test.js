// AGE329: a design pick answered on its card leaves no open check asking for the same pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerAsk } from '../../shared/asks.js';

const BOARD = 'https://claude.ai/artifact/ABC123';
const pickCheck = `FRO1: At ${BOARD}, is look A, B or C the calmest dot? Comment your pick`;
const buildCheck = `FRO2: In the Drum Kit grid, is the dot calm in each theme? Board: ${BOARD}`;
const linkedPick = 'FRO1: Comment A, B or C on the board';

function docWith(ticket) {
  const epic = { id: 'FRO9', title: 'epic', checks: [{ text: pickCheck }, { text: buildCheck }, { text: linkedPick, link: { url: BOARD } }] };
  return { sections: [{ id: 'in-progress', tasks: [epic, ticket] }, { id: 'done', tasks: [] }] };
}
const checked = doc => doc.sections[0].tasks[0].checks.map(c => !!c.checked);

for (const [name, ticket, key] of [
  ['a waitingOn pick card', { id: 'FRO3', title: 't', waitingOn: `Tal's pick on ${BOARD}` }, 'W'],
  ['an ask with --board', { id: 'FRO3', title: 't', asks: [{ n: 1, at: '', text: 'Which dot look?', state: 'open', media: { board: BOARD } }] }, '1'],
]) {
  test(`answering ${name} ticks the pick checks for that board and no build check`, () => {
    const doc = docWith(structuredClone(ticket));
    const out = answerAsk(doc, 'FRO3', key, { action: 'answer', reply: 'A', isLive: () => true });
    assert.deepEqual(checked(doc), [true, false, true]);
    assert.match(doc.sections[0].tasks[0].checks[0].checkedNote, /A$/);
    assert.equal(out.ticked.length, 2);
  });
}

test('dismissing a pick card ticks nothing', () => {
  const doc = docWith({ id: 'FRO3', title: 't', waitingOn: `Tal's pick on ${BOARD}` });
  answerAsk(doc, 'FRO3', 'W', { action: 'dismiss' });
  assert.deepEqual(checked(doc), [false, false, false]);
});
