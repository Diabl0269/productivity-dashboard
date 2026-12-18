// AGE332: a check with a clip says in plain words what to listen for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenCheckProblem } from '../../shared/review.js';

const audio = 'FRO1/a.wav';

test('a sound check without a listen-for sentence or with filter jargon is refused', () => {
  assert.match(listenCheckProblem({ audio, text: 'Does the new take sound better?' }), /listen for/);
  assert.match(listenCheckProblem({ audio, text: 'Listen for the resonant bump. Same?' }), /resonant bump/);
  assert.match(listenCheckProblem({ audio, text: 'Listen for the knee. Same?' }), /knee/);
  assert.match(listenCheckProblem({ audio, text: 'Listen for the harmonics. Same?' }), /harmonics/);
});

test('plain words and checks without a clip pass', () => {
  assert.equal(listenCheckProblem({ audio, text: 'Listen for the first half second: is the new take brighter?' }), null);
  assert.equal(listenCheckProblem({ text: 'Is the knee of the curve readable?' }), null);
});

test('a pick over several clips says what to reply with (FRO2678)', () => {
  const clips = ['real', 'low', 'lower'].map(label => ({ label, audio: `FRO1/${label}.wav` }));
  const check = text => ({ audio, clips, text });
  assert.match(listenCheckProblem(check('Listen for a deeper croak. Which sounds most like a frog?')), /Reply with/);
  assert.equal(listenCheckProblem(check('Listen for a deeper croak. Which is it? Reply with low, lower or none.')), null);
  assert.equal(listenCheckProblem(check('Listen for a deeper croak. Is low deeper than lower?')), null);
});

test('a same-sound claim is a measurement, not a check (FRO2829: FRO2703, FRO2579)', () => {
  assert.match(listenCheckProblem({ audio, text: 'The two takes should sound the same. Do they?' }), /"no difference" is a measurement/);
  assert.match(listenCheckProblem({ audio, text: 'Listen for the release: does it sound almost the same?' }), /measurement/);
});
