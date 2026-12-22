/**
 * PRO223 (bug kind: check-tal-should-not-get): a check Claude can run itself is refused by `ch tasks review`: a UI flow
 * walked on a test job, what a `ch` command prints, and what a command lists or refuses. One test per shape; taste
 * questions about the same things still pass.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOwnerProblem } from '../../shared/review.js';

const refused = (texts, why) => {
  for (const text of texts) {
    assert.match(checkOwnerProblem(text) || '', why, text);
    assert.match(checkOwnerProblem(text, { video: 'a.mp4', image: 'a.png' }) || '', why, `evidence does not lift: ${text}`);
  }
};

test('a UI flow on a test job is the session\'s to walk', () => {
  refused([
    'PRO187: On a test job: Add job, change its schedule, Run now, View log, then Delete, using only the keyboard: does each step work?',
    'Add job, change schedule, Run now, View log and Delete on a test job, keyboard only: does it all work?',
    'On a throwaway ticket, press Enter then Esc: does the window close?',
  ], /test job or ticket/);
});

test('what a ch command prints is the session\'s to read', () => {
  refused([
    'PRO204: In ch tasks ready, does an epic with an open unblocks question to you read Not ready, and Ready again once you answer it?',
    'Does `ch tasks ready` show the epic as Not ready while its question is open?',
  ], /ch command/);
});

test('what a command lists or refuses is the session\'s to run', () => {
  refused([
    'PRO209: When a question repeats one you already answered on a test ticket, does the command list the earlier answer and refuse to post until --not-same is given?',
  ], /test job or ticket|command/);
  refused([
    'When a question repeats an answered one, does the command list the earlier answer and refuse to post?',
    'Does it post only once --not-same is given?',
  ], /command/);
});

test('taste questions still pass', () => {
  for (const text of [
    'Is this calm/readable?',
    'On a test job, is the Delete confirm clear at a glance?',
    'Does the ch tasks ready list read well at a glance?',
    'Is the ch tasks ready list readable at a glance?',
    'Using only the keyboard, does moving between cards feel natural?',
    'Does the new layout work for you?',
    'Open Automations: is the Add job form clear at a glance?',
    'Does the refusal message read clearly to you?',
    'In the command palette, does the list of places read well?',
    'In the terminal panel, is the command list easy to scan?',
    'In the terminal panel, does the command list read well?',
  ]) assert.equal(checkOwnerProblem(text), null, text);
});

test('a command only Tal can run, quoted as code, still passes', () => {
  for (const text of [
    'Run `gh secret set TOKEN --repo a/b`, paste your token: does it say it saved?',
    'Run this and paste the secret when asked:\n```\ngh secret set TOKEN --repo a/b\n```',
  ]) assert.equal(checkOwnerProblem(text), null, text);
});
