/**
 * cli/test/answered-before.test.js
 * PRO209: `ch tasks ask` / `ch tasks interpret` list what Tal already answered, decided or dismissed on the
 * ticket, its epic and its lane, and refuse without --not-same. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { answeredBefore, shareKeyWords } from '../../shared/answered-before.js';

const CH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const PLAIN = '## In plain words\n**What you\'ll notice:** x\n**Why it matters:** y\n**How to check it:** open it\n\n## Technical detail (for Claude)\nz';
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], description: PLAIN, project: 'productivity', created: '2026-01-01', updated: '2026-01-01', ...extra });
const mk = (bySection) => ({ version: 1, meta: { dailyPlan: { date: '2026-01-01', taskIds: [], carriedIds: [] } }, sections: ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({ id, name: id, tasks: bySection[id] || [] })) });
const answered = (text, answer) => ({ n: 1, at: '2026-12-16T00:00:00Z', text, state: 'answered', answer });

// The two 2026-12-16 cases: a repeat in the same epic, and a decision recorded on a sibling.
const doc = () => mk({
  'in-progress': [
    task('T10', { type: 'epic', lane: 'a' }),
    task('T1', { parentId: 'T10', asks: [answered('Which retry limit should the upload queue use?', 'A: 5 attempts')] }),
    task('T2', { parentId: 'T10', decisions: [{ at: '2026-12-16', text: 'Eval budget approved: spend up to 80 dollars on the prompt evals' }] }),
    task('T3', { parentId: 'T10' }),
    task('T11', { lane: 'other', asks: [answered('Which retry limit should the upload queue use?', 'B')] }),
  ],
});

test('PRO209: key words match a repeated question, not an unrelated one', () => {
  assert.equal(shareKeyWords('What retry limit for the upload queue?', 'Which retry limit should the upload queue use?'), true);
  assert.equal(shareKeyWords('Rename the export command', 'Which retry limit should the upload queue use?'), false);
});

test('PRO209: finds the answered ask and the decision in the epic, not in another lane', () => {
  const d = doc();
  const t3 = d.sections[3].tasks.find(t => t.id === 'T3');
  const ask = answeredBefore(d, t3, 'Retry limit for upload queue: 5 attempts ok?');
  assert.deepEqual(ask.map(r => `${r.id}:${r.kind}`), ['T1:ask']);
  const budget = answeredBefore(d, t3, 'Can the prompt evals spend 80 dollars of budget?');
  assert.deepEqual(budget.map(r => `${r.id}:${r.kind}`), ['T2:decision']);
});

function ch(d, ...args) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-ab-'));
  fs.writeFileSync(path.join(h, 'tasks.json'), JSON.stringify(d));
  const r = spawnSync(process.execPath, [CH, ...args], { env: { ...process.env, CH_HOME: h }, encoding: 'utf8' });
  return { r, doc: JSON.parse(fs.readFileSync(path.join(h, 'tasks.json'), 'utf8')) };
}
const Q = 'Retry limit for the upload queue: is 5 attempts ok?';
const DETAILS = 'Open the settings file and read the upload retry value; this decides the limit for every queue at once.';

test('PRO209: ch tasks ask lists the earlier answer and does not post until --not-same is given', () => {
  const blocked = ch(doc(), 'tasks', 'ask', 'T3', Q, '--details', DETAILS);
  assert.notEqual(blocked.r.status, 0);
  assert.match(blocked.r.stderr, /already have answered/);
  assert.match(blocked.r.stderr, /T1 ask: Which retry limit/);
  assert.match(blocked.r.stderr, /A: 5 attempts/);
  assert.equal((blocked.doc.sections[3].tasks.find(t => t.id === 'T3').asks || []).length, 0);
  const posted = ch(doc(), 'tasks', 'ask', 'T3', Q, '--details', DETAILS, '--not-same', 'this is about the download queue');
  assert.equal(posted.r.status, 0, posted.r.stderr);
  assert.equal(posted.doc.sections[3].tasks.find(t => t.id === 'T3').asks.length, 1);
});

test('PRO209: a new topic posts without --not-same; ch tasks interpret is guarded the same way', () => {
  const fresh = ch(doc(), 'tasks', 'ask', 'T3', 'Rename the export command to Bounce?', '--details', 'Open the command list and read the export entry; its name is used in every message.');
  assert.equal(fresh.r.status, 0, fresh.r.stderr);
  const blocked = ch(doc(), 'tasks', 'interpret', 'T3', 'Retry limit for the upload queue stays at 5 attempts');
  assert.notEqual(blocked.r.status, 0);
  assert.match(blocked.r.stderr, /already have answered/);
  const ok = ch(doc(), 'tasks', 'interpret', 'T3', 'Retry limit for the upload queue stays at 5 attempts', '--not-same', 'download queue');
  assert.equal(ok.r.status, 0, ok.r.stderr);
});

// PRO230: a question a session took back was never judged, so asking it again is not a repeat.
test('PRO230: an ask withdrawn from the CLI does not block; one dismissed on the dashboard does', () => {
  const open = { n: 1, at: '2026-12-16T00:00:00Z', text: 'Which retry limit should the upload queue use?', state: 'open' };
  const d = mk({ 'in-progress': [task('T10', { type: 'epic' }), task('T1', { parentId: 'T10', asks: [open] }), task('T3', { parentId: 'T10' })] });
  const gone = ch(d, 'tasks', 'answer', 'T1', '1', '--dismiss');
  assert.equal(gone.r.status, 0, gone.r.stderr);
  const t = (doc, id) => doc.sections[3].tasks.find(x => x.id === id);
  assert.deepEqual(answeredBefore(gone.doc, t(gone.doc, 'T3'), Q), []);
  t(d, 'T1').asks = [{ ...open, state: 'dismissed' }];
  assert.equal(answeredBefore(d, t(d, 'T3'), Q).length, 1);
});
