import test from 'node:test';
import assert from 'node:assert/strict';
import { checkOwnerProblem } from '../../shared/review.js';

// BAC231: a check never asks the reviewer to score songs or to read a rule-check result.
test('a check asking the reviewer to score or to read a rule check is refused, attached evidence or not', () => {
  const evidence = { project: '/p.agsproj', audio: true, link: 'https://example.test' };
  for (const text of [
    'BAC1: Open AI evals, score any song with a section over 8 bars. Is the result right?',
    'Rate these songs from the fresh set, do they sound good?',
    'Open the song and look at the rule checks: is sectionChange right?',
    'The rule check "bare bars" passes on the new song. Agree?',
  ]) assert.match(checkOwnerProblem(text, evidence) || '', /scores are automatic|rule-check result/, text);
});

test('listening checks and score UI checks are still allowed', () => {
  for (const text of [
    'Play the trance song: does every part stay audible, or does it still sound dull?',
    'Click the Score header: do the rows sort the way you expect?',
    'Open the eval page: does the line saying scores are automatic read clearly?',
  ]) assert.equal(checkOwnerProblem(text, { audio: true }), null, text);
});
