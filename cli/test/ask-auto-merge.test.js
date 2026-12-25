import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoMergeProblem, cleanSha, isPlainMergeOption } from '../../shared/ask-auto-merge.js';
import { addAsk, resolveAsk, reopenAsk, answerAsk, cleanAsks } from '../../shared/asks.js';

const PR = 'https://github.com/o/r/pull/12';
const SHA = 'a'.repeat(40);
const base = { text: 'Merge PR #12 (r)? It deploys the page', mergePr: PR, options: ['A: Merge', 'B: Keep held'], noMedia: 'website change, nothing to open', details: 'Changes the download page text. Roll back by reverting. CI green on the branch.' };
const task = () => ({ id: 'WEB1' });
const file = (over = {}) => { const t = task(); addAsk(t, { ...base, mergeHead: SHA, ...over }); return t; };

test('an unconditional one-PR merge question stores autoMerge and the head', () => {
  const [a] = file().asks;
  assert.equal(a.autoMerge, true);
  assert.equal(a.mergeHead, SHA);
});

test('a condition, a second PR or a non-plain option A turns it off', () => {
  assert.equal(file({ details: `${base.details} Merge once the other one lands.` }).asks[0].autoMerge, undefined);
  assert.equal(file({ text: 'Merge PR #12 and #13 (r)?' }).asks[0].autoMerge, undefined);
  assert.equal(file({ options: ['A: Merge and deploy', 'B: Keep held'] }).asks[0].autoMerge, undefined);
  assert.match(autoMergeProblem({ mergePr: PR, options: [] }), /option A/);
  assert.equal(isPlainMergeOption('Merge it'), true);
});

test('a short sha is refused', () => {
  assert.equal(cleanSha('abc1234'), '');
  assert.throws(() => file({ mergeHead: 'abc1234' }), /merge-head/);
});

test('the answer records where it was made, and reopening forgets it', () => {
  const t = file();
  resolveAsk(t, '1', { action: 'answer', reply: 'A', via: 'dashboard' });
  assert.equal(t.asks[0].answeredVia, 'dashboard');
  assert.equal(t.asks[0].answer, 'A: Merge');
  reopenAsk(t, '1');
  assert.equal(t.asks[0].answeredVia, undefined);
});

test('a CLI answer says cli', () => {
  const t = file();
  answerAsk({ sections: [{ id: 'in-progress', tasks: [t] }] }, 'WEB1', '1', { action: 'answer', reply: 'A', via: 'cli' });
  assert.equal(t.asks[0].answeredVia, 'cli');
});

test('a dashboard load keeps the three fields', () => {
  const t = file();
  resolveAsk(t, '1', { action: 'answer', reply: 'A', via: 'dashboard' });
  const [a] = cleanAsks(t).asks;
  assert.deepEqual([a.autoMerge, a.mergeHead, a.answeredVia], [true, SHA, 'dashboard']);
});
