import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSettingStepsProblem, soundCheckNeedsProjectProblem, soundCheckNoProjectProblem } from '../../shared/review.js';

// FRO3237: a check that relies on a mode or setting says how to set it, whatever is attached.
test('a check that depends on a setting without saying how is refused', () => {
  const bad = 'FRO1: In the timeline, on a track recorded with Notes on Snap to key, do the notes of the clip made while you sing match the clip from right-click Convert to MIDI?';
  assert.match(checkSettingStepsProblem({ text: bad, project: 'a.agsproj' }), /Notes setting/);
  assert.match(checkSettingStepsProblem({ text: 'In the Mixer, with Mono turned on, does the meter stay centred?' }), /Mono/);
});

test('saying how to set it, or naming no setting, passes', () => {
  for (const text of [
    'In the side pane click Notes and choose Snap to key. On a take recorded with Notes on Snap to key, do the notes match?',
    'In the Mixer, with Reverb on the Drums card turned up, is the tail smooth?',
    'With Reverb on the Master strip, is the meter readable?',
    'Does the Notes switch sit level with its label?',
  ]) assert.equal(checkSettingStepsProblem({ text }), null, text);
});

// AGE475: "Listen" as a label on screen is not an ear check.
test('a Listen heading, chip or list item needs no project; listening still does', () => {
  const checks = (text) => [{ text, noProject: 'tracker page, no saved project' }];
  for (const text of [
    'On the Checks page, is Quick look, Listen, Try in the app the order you want?',
    'Is the Listen group heading easy to spot?',
    "Is the 'Listen' chip readable?",
  ]) {
    assert.equal(soundCheckNeedsProjectProblem(checks(text)), null, text);
    assert.equal(soundCheckNoProjectProblem([{ text, noProject: 'no saved project' }]), null, text);
  }
  for (const text of ['Listen for the tail: does it fade smoothly?', 'Open the song, listen: is the bass louder?', 'First, listen, then say which is warmer?']) {
    assert.match(soundCheckNeedsProjectProblem(checks(text)), /ear check/, text);
  }
});
