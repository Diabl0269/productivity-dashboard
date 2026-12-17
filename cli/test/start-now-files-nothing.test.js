// PRO212: an answer that only starts a session files no note, no ticket and no blocker (synthetic data only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { resolveAsk } from '../../shared/asks.js';
import { pendingAnswers } from '../../shared/review-filing.js';
import { startNowAnswer } from '../../shared/ask-start-now.js';

const CH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const options = [{ key: 'A', text: 'Start it now' }, { key: 'B', text: 'Later, ask again in 3 days' }, { key: 'C', text: 'No, keep it parked' }];
const open = () => ({ n: 1, at: '2026-03-01T10:00:00.000Z', text: 'Needs you at the Mac: T2 needs a session you start. Start "x" now?', state: 'open', options });
const replies = [['the card button', startNowAnswer({ options })], ['the option key', 'A']];
const sections = ['todo', 'in-progress', 'review', 'done', 'archive'];

for (const [how, reply] of replies) {
  for (const section of sections) {
    test(`Start it now by ${how} on a ${section} ticket nobody is running files nothing`, () => {
      const task = { id: 'T2', asks: [open()] };
      const r = resolveAsk(task, '1', { action: 'answer', reply, section, isLive: () => false });
      assert.equal(r.note, null);
      assert.equal(r.file, false);
      assert.match(r.decision.text, /Start it now/);
      assert.equal(task.asks[0].answer, reply === 'A' ? 'A: Start it now' : reply, 'the autorun mark stays');
      const doc = { sections: [{ id: section, tasks: [task] }] };
      assert.deepEqual(pendingAnswers(doc), []);
    });
  }
}

test('notes send files nothing and adds no blocker', () => {
  const base = { checked: false, priority: 'medium', created: '2026-03-01', updated: null, subtasks: [], checks: [], links: [] };
  const task = { ...base, id: 'T2', title: 'Screen work', parentId: 'T1', asks: [open()] };
  resolveAsk(task, '1', { action: 'answer', reply: startNowAnswer({ options }), section: 'todo', isLive: () => false });
  const doc = {
    version: 1,
    sections: ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({
      id, name: id, tasks: id === 'todo' ? [{ ...base, id: 'T1', title: 'Epic', type: 'epic', lane: 'x' }, task] : [],
    })),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-start-now-test-'));
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc));
  const run = (args) => spawnSync(process.execPath, [CH, ...args], { env: { ...process.env, CH_HOME: dir }, encoding: 'utf8' });
  const sent = run(['tasks', 'notes', 'send']);
  assert.equal(sent.status, 0, sent.stderr);
  const after = JSON.parse(run(['tasks', 'list', '--json']).stdout);
  assert.equal(JSON.stringify(after).includes('Tal answered'), false);
  const t2 = JSON.parse(run(['tasks', 'get', 'T2', '--json']).stdout);
  assert.deepEqual(t2.blockedBy || [], []);
  assert.equal((t2.reviewNotes || []).length, 0);
});
