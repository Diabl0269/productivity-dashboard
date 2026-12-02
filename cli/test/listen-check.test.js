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

test('plain words, a same-sound claim and checks without a clip pass', () => {
  assert.equal(listenCheckProblem({ audio, text: 'Listen for the first half second: is the new take brighter?' }), null);
  assert.equal(listenCheckProblem({ audio, text: 'The two takes should sound the same. Do they?' }), null);
  assert.equal(listenCheckProblem({ text: 'Is the knee of the curve readable?' }), null);
});
