/**
 * PRO252, bug kind epic-never-closes: a ticked (or handed-on) check no longer needs Tal, so an epic whose checks
 * are all done goes straight to Done when its last ticket closes. Anything that still needs a look (an unsent review
 * note, an open checklist item, an open reading) still stops it in review. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { epicNeedsTal, rollUpAfterClose, rollUpIntoEpic } from '../../shared/review.js';

const AT = '2026-03-01T09:00:00Z';
const ticked = { text: 'looks right', checked: true, addedAt: AT };
const handed = { text: 'handed on', checked: false, handedTo: 'claude', addedAt: AT };
const NOTE = { n: 1, at: AT, text: 'Smaller font', kind: 'fix', state: 'new' };

const epic = (extra = {}) => ({ id: 'E1', type: 'epic', title: 'Shelf', result: { at: AT, shipped: ['C1: x'] }, checks: [ticked, handed], ...extra });
const docOf = (e, kidSection = 'done') => {
  const kid = { id: 'C1', type: 'task', parentId: 'E1' };
  const sections = ['in-progress', 'review', 'done', 'archive'].map(id => ({ id, tasks: [] }));
  sections[0].tasks.push(e);
  sections.find(s => s.id === kidSection).tasks.push(kid);
  return { meta: {}, sections };
};
const closeTo = e => rollUpAfterClose(docOf(e), 'E1').map(m => m.to);

test('PRO252: an epic with every check ticked or handed on goes straight to done', () => {
  assert.equal(epicNeedsTal(epic()), false);
  assert.deepEqual(closeTo(epic()), ['done']);
  assert.equal(epicNeedsTal(epic({ checks: [ticked, { text: 'open one', checked: false }] })), true);
});

test('PRO252: a fully ticked epic with an unsent review note still stops in review', () => {
  assert.equal(epicNeedsTal(epic({ reviewNotes: [NOTE] })), true);
  assert.deepEqual(closeTo(epic({ reviewNotes: [NOTE] })), ['review']);
  assert.deepEqual(closeTo(epic({ reviewNotes: [{ ...NOTE, state: 'filed' }] })), ['done']);
});

test('PRO252: an epic with a note but no result and no checks stops in review too', () => {
  assert.deepEqual(closeTo(epic({ result: undefined, checks: [], reviewNotes: [NOTE] })), ['review']);
});

test('PRO252: a fully ticked epic with an open checklist item or an open reading still stops in review', () => {
  assert.deepEqual(closeTo(epic({ subtasks: [{ text: 'sweep', checked: false }] })), ['review']);
  assert.deepEqual(closeTo(epic({ description: 'Interpretation: the shelf is the top one' })), ['review']);
});

test('PRO252: the last child shipping with no checks sends a ticked epic to done, and to review with an unsent note', () => {
  for (const [extra, done] of [[{}, true], [{ reviewNotes: [NOTE] }, false]]) {
    const doc = docOf(epic(extra), 'in-progress');
    const kid = doc.sections[0].tasks.find(t => t.id === 'C1');
    kid.result = { at: AT, shipped: ['did it'], ci: 'all passed' };
    const r = rollUpIntoEpic(doc, kid, [], { now: AT });
    assert.equal(r.moveEpicToDone, done);
    assert.equal(r.moveEpicToReview, !done);
  }
});
