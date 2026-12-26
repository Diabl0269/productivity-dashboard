// PRO245: the queue of the Checks page's player (shared/check-player.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const load = () => import('../../shared/check-player.js');
const look = (text, extra = {}) => ({ text, checked: false, image: 'X/still.png', ...extra });
const task = (id, checks, extra = {}) => ({ id, title: id, type: 'task', checks, ...extra });
const docOf = (inProgress, extra = []) => ({ sections: [{ id: 'in-progress', tasks: inProgress }, ...extra] });
const ids = list => list.map(e => `${e.ticketId}:${e.checkText}`);

test('only unticked look checks are queued (a clip or a still)', async () => {
  const { lookEntries } = await load();
  const doc = docOf([task('T1', [
    look('still'), { text: 'clip', video: 'X/a.mp4' }, { text: 'sound', audio: 'X/a.wav' }, { text: 'by hand' },
    look('held', { heldPr: { pr: 'u', branch: 'b' } }), look('Sign in to the console'), look('ticked', { checked: true }),
    look('handed', { handedTo: 'T9' }),
  ])], [{ id: 'done', tasks: [task('T2', [look('done ticket')])] }, { id: 'todo', tasks: [task('T3', [look('todo task')])] }]);
  assert.deepEqual(ids(lookEntries(doc)), ['T1:still', 'T1:clip']);
  assert.deepEqual(lookEntries(doc)[0], { ticketId: 'T1', checkText: 'still' });
});

test('a check with a review note does not come back', async () => {
  const { lookEntries } = await load();
  const doc = docOf([task('T1', [look('noted'), look('filed'), look('open')], { reviewNotes: [
    { n: 1, text: 'x', check: 'noted', state: 'new' }, { n: 2, text: 'y', check: 'filed', state: 'filed' }, { n: 3, text: 'general', state: 'new' },
  ] })]);
  assert.deepEqual(ids(lookEntries(doc)), ['T1:open']);
});

test('a check an open question draws is left out, also one linked from another ticket', async () => {
  const { lookEntries } = await load();
  const ask = { n: 1, state: 'open', text: 'Round or square?', checkRefs: [{ id: 'T1', text: 'asked' }] };
  const doc = docOf([task('T1', [look('asked'), look('plain')]), task('T2', [], { asks: [ask] })]);
  assert.deepEqual(ids(lookEntries(doc)), ['T1:plain']);
  ask.state = 'answered';
  assert.deepEqual(ids(lookEntries(doc)), ['T1:asked', 'T1:plain']);
});

test('the queue follows the page order and puts skipped checks last', async () => {
  const { playQueue, entryKey } = await load();
  const doc = docOf([task('T1', [look('a'), look('b')]), task('T2', [look('c')]), task('T3', [look('d')])]);
  assert.deepEqual(ids(playQueue(doc, { order: ['T3', 'T1'] })), ['T3:d', 'T1:a', 'T1:b', 'T2:c']);
  const skipped = new Set([entryKey({ ticketId: 'T1', checkText: 'a' }), entryKey({ ticketId: 'T3', checkText: 'd' })]);
  assert.deepEqual(ids(playQueue(doc, { order: ['T3', 'T1', 'T2'], skipped })), ['T1:b', 'T2:c', 'T3:d', 'T1:a']);
});

test('scope is one ticket: its own checks, rolled-up ones included', async () => {
  const { playQueue, lookCounts } = await load();
  const doc = docOf([task('E1', [look('T1: rolled up')], { type: 'epic' }), task('T1', [look('a')], { parentId: 'E1' })]);
  assert.deepEqual(ids(playQueue(doc, { scope: 'E1' })), ['E1:T1: rolled up']);
  assert.deepEqual([...lookCounts(doc)], [['E1', 1], ['T1', 1]]);
});

test('a check ticked elsewhere or gone leaves the queue; the same text twice is one entry', async () => {
  const { playQueue } = await load();
  const t = task('T1', [look('a'), look('b'), look('b')]);
  const doc = docOf([t]);
  assert.deepEqual(ids(playQueue(doc)), ['T1:a', 'T1:b']);
  t.checks[0].checked = true;
  assert.deepEqual(ids(playQueue(doc)), ['T1:b']);
  t.checks = [];
  assert.deepEqual(playQueue(doc), []);
});
