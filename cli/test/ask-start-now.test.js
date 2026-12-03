// AGE353: Start it now on a "Needs you at the Mac" card opens the session at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startNowPrompt, startNowAnswer, parentEpicId, START_NOW_MARK } from '../../shared/ask-start-now.js';
import { claudeCodeSessionUrl } from '../../shared/claude-deeplink.js';

const tasks = {
  todo: [
    { taskId: 'AGE287', type: 'epic' },
    { taskId: 'AGE300', type: 'feature', parentId: 'AGE287' },
    { taskId: 'AGE353', type: 'task', parentId: 'AGE300' },
    { taskId: 'LOOSE', type: 'task' },
  ],
};
const options = [{ key: 'A', text: 'Start it now' }, { key: 'B', text: 'Later, ask again in 3 days' }, { key: 'C', text: 'No, keep it parked' }];
const card = (over = {}) => ({ ids: ['AGE353'], text: 'Needs you at the Mac: AGE353 needs a session you start. Start "x" now?', options, ...over });

test('A on a Mac card gives /ship-task <epic> <ticket>, epic found through a feature', () => {
  assert.equal(parentEpicId(tasks, 'AGE353'), 'AGE287');
  assert.equal(startNowPrompt(tasks, card(), 'A'), '/ship-task AGE287 AGE353');
  assert.equal(startNowPrompt(tasks, card(), 'a'), '/ship-task AGE287 AGE353');
});

test('B, C, other questions, other A options and tickets without an epic do not open', () => {
  assert.equal(startNowPrompt(tasks, card(), 'B'), null);
  assert.equal(startNowPrompt(tasks, card(), 'C'), null);
  assert.equal(startNowPrompt(tasks, card({ text: 'Which colour?' }), 'A'), null);
  assert.equal(startNowPrompt(tasks, card({ options: [{ key: 'A', text: 'Ship it' }] }), 'A'), null);
  assert.equal(startNowPrompt(tasks, card({ ids: ['LOOSE'] }), 'A'), null);
});

test('the stored answer carries the mark autorun reads as already started', () => {
  assert.equal(startNowAnswer(card()), `A: Start it now ${START_NOW_MARK}`);
  assert.equal(startNowAnswer(card()), 'A: Start it now (opened from the card)');
});

test('the link opens in the session folder like the lane card Start', () => {
  const url = new URL(claudeCodeSessionUrl(startNowPrompt(tasks, card(), 'A'), '/Users/me/suite'));
  assert.equal(url.searchParams.get('prompt'), '/ship-task AGE287 AGE353');
  assert.equal(url.searchParams.get('folder'), '/Users/me/suite');
});
