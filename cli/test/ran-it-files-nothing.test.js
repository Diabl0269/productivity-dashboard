// FRO3069: an answer "I ran it" to a "Run X. Done?" ask files no note, no ticket and no blocker (synthetic data only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { resolveAsk } from '../../shared/asks.js';
import { pendingAnswers } from '../../shared/review-filing.js';
import { ranIt, startsSession } from '../../shared/ask-start-now.js';

const CH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const options = [{ key: 'A', text: 'I ran it' }, { key: 'B', text: 'Later' }];
const question = 'Run the hook installer: the installed hooks are older than the repo\'s. Done?';
const open = () => ({ n: 1, at: '2026-03-01T10:00:00.000Z', text: question, state: 'open', options });
const replies = [['the option key', 'A', 'A: I ran it'], ['the full option text', 'A: I ran it', 'A: I ran it'], ['plain words', 'I ran it', 'I ran it']];
const sections = ['todo', 'in-progress', 'review', 'done', 'archive'];

test('only a confirmation of a run counts', () => {
  assert.equal(ranIt(question, 'A: I ran it'), true);
  assert.equal(ranIt(question, 'I ran it, but it failed on step 2'), true, 'prefix match, same as Start it now');
  assert.equal(ranIt(question, 'B: Later'), false);
  assert.equal(ranIt('Which design?', 'A: I ran it'), false);
  assert.equal(startsSession('Which design?', 'A: I ran it'), false);
});

for (const [how, reply, stored] of replies) {
  for (const section of sections) {
    test(`I ran it by ${how} on a ${section} ticket nobody is running files nothing`, () => {
      const task = { id: 'T2', asks: [open()] };
      const r = resolveAsk(task, '1', { action: 'answer', reply, section, isLive: () => false });
      assert.equal(r.note, null);
      assert.equal(r.file, false);
      assert.match(r.decision.text, /I ran it/);
      assert.equal(task.asks[0].answer, stored);
      assert.deepEqual(pendingAnswers({ sections: [{ id: section, tasks: [task] }] }), []);
    });
  }
}

test('notes send files nothing and adds no blocker', () => {
  const base = { checked: false, priority: 'medium', created: '2026-03-01', updated: null, subtasks: [], checks: [], links: [] };
  const task = { ...base, id: 'T2', title: 'Hooks', parentId: 'T1', asks: [open()] };
  resolveAsk(task, '1', { action: 'answer', reply: 'A: I ran it', section: 'done', isLive: () => false });
  const doc = {
    version: 1,
    sections: ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({
      id, name: id, tasks: id === 'done' ? [{ ...base, id: 'T1', title: 'Epic', type: 'epic', lane: 'x' }, task] : [],
    })),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-ran-it-test-'));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc));
  const run = (args) => spawnSync(process.execPath, [CH, ...args], { env: { ...process.env, CH_HOME: dir }, encoding: 'utf8' });
  const sent = run(['tasks', 'notes', 'send']);
  assert.equal(sent.status, 0, sent.stderr);
  assert.equal(JSON.stringify(JSON.parse(run(['tasks', 'list', '--json']).stdout)).includes('answered "'), false);
  const t2 = JSON.parse(run(['tasks', 'get', 'T2', '--json']).stdout);
  assert.deepEqual(t2.blockedBy || [], []);
  assert.equal((t2.reviewNotes || []).length, 0);
});
