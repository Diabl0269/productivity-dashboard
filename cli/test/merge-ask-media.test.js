import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addAsk, taskAsks, groupAsks, bareMergeWaitError, bareWaitError, cleanAsks } from '../../shared/asks.js';
import { autoByDefault } from '../../shared/epic-ready.js';
import { planFiling, applyFiling } from '../../shared/review-filing.js';

const DETAILS = 'The title bar of the AI panel: open it, hover the buttons, say if the spacing is right.';
const PR = 'https://github.com/example/repo/pull/1';
const ask = extra => addAsk({ id: 'X1' }, { text: 'Merge it?', mergePr: PR, details: DETAILS, ...extra });

test('a merge ask needs a clip or picture AND a project', () => {
  assert.throws(() => ask({}), /clip or picture/);
  assert.throws(() => ask({ media: { project: 'a/p.agsproj' } }), /clip or picture/);
  assert.throws(() => ask({ media: { video: 'a/v.mp4' } }), /clip or picture/);
  for (const media of [{ video: 'a/v.mp4' }, { audio: 'a/a.wav' }, { image: 'a/i.png' }]) {
    assert.ok(ask({ media: { ...media, project: 'a/p.agsproj' } }));
  }
});

test('--no-media records the reason and carries it to the card', () => {
  const task = { id: 'X1' };
  addAsk(task, { text: 'Merge it?', mergePr: PR, details: DETAILS, noMedia: 'a CI-only change' });
  assert.equal(cleanAsks(task).asks[0].noMedia, 'a CI-only change', 'a dashboard save keeps it');
  const rows = taskAsks(task);
  assert.equal(rows[0].noMedia, 'a CI-only change');
  assert.equal(groupAsks(rows.map(r => ({ ...r, id: 'X1', title: 't' })))[0].noMedia, 'a CI-only change');
  assert.throws(() => ask({ noMedia: ' ' }), /reason/);
  assert.throws(() => addAsk({ id: 'X1' }, { text: 'Which one?', details: DETAILS, noMedia: 'why' }), /--merge-pr only/);
});

test('a merge question without --merge-pr is refused', () => {
  assert.throws(() => addAsk({ id: 'X1' }, { text: 'Merge PR #12?', details: DETAILS }), /--merge-pr/);
});

test('a waiting-on line asking Tal to merge a PR is refused', () => {
  assert.match(bareMergeWaitError('Tal: AI panel title bar (PR #1652): merge it?'), /--merge-pr/);
  assert.equal(bareMergeWaitError('Tal: run python3 scripts/claude-hooks/install.py'), '');
  assert.equal(bareMergeWaitError('Claude: proof of PR #1343, then merge'), '');
});

test('a waiting-on line asking Tal to listen or watch is refused (FRO2581)', () => {
  assert.match(bareWaitError('Tal: listen to the rebuilt clips (checks on X1)'), /--audio/);
  assert.match(bareWaitError('Tal: watch the proof clip'), /--video/);
  assert.equal(bareWaitError('Tal: run the install script'), '');
  assert.equal(bareWaitError('Claude: listen to the render'), '');
});

test('a new epic gets auto unless it is a later bucket or says no-auto', () => {
  assert.deepEqual(autoByDefault({ title: 'Synth follow-ups', labels: ['model:sonnet'] }), ['model:sonnet', 'auto']);
  assert.deepEqual(autoByDefault({ title: 'Synth: later', labels: [] }), []);
  assert.deepEqual(autoByDefault({ title: 'Synth', labels: ['no-auto'] }), ['no-auto']);
});

test('File review creates its epic with auto', () => {
  const note = { n: 1, at: '2026-11-01T00:00:00Z', text: 'fix this', kind: 'fix', area: 'synth', state: 'new' };
  const doc = { meta: {}, sections: [{ id: 'todo', tasks: [] }, { id: 'done', tasks: [{ id: 'X1', title: 't', reviewNotes: [note] }] }, { id: 'backlog', tasks: [] }] };
  let n = 1;
  applyFiling(doc, planFiling(doc), { newId: () => `X${++n}` });
  const epic = doc.sections.flatMap(s => s.tasks).find(t => t.type === 'epic');
  assert.ok(epic.labels.includes('auto'));
});

test('CLI: add --type epic adds auto, lint warns without it, a merge waiting-on is refused', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'age346-'));
  fs.copyFileSync(fileURLToPath(new URL('./fixtures/tasks.sample.json', import.meta.url)), path.join(home, 'tasks.json'));
  const CH = fileURLToPath(new URL('../../ch', import.meta.url));
  const ch = (...args) => spawnSync(process.execPath, [CH, ...args], { encoding: 'utf8', env: { ...process.env, CH_HOME: home } });
  const added = ch('tasks', 'add', 'Synth follow-ups', '--type', 'epic', '--lane', 'synth', '--label', 'model:sonnet', '--no-project', '--json');
  assert.equal(added.status, 0, added.stderr);
  const { id } = JSON.parse(added.stdout);
  assert.ok(JSON.parse(ch('tasks', 'get', id, '--json').stdout).labels.includes('auto'));
  // The ticket's own check: an epic waiting on another one shows auto at once and is held by readiness.
  const second = JSON.parse(ch('tasks', 'add', 'Synth next', '--type', 'epic', '--lane', 'synth', '--label', 'model:sonnet', '--no-project', '--blocked-by', id, '--json').stdout).id;
  const ready = JSON.parse(ch('tasks', 'ready', '--json').stdout).epics.find(e => e.id === second);
  assert.deepEqual([ready.auto, ready.ready], [true, false]);
  ch('tasks', 'update', id, '--remove-label', 'auto');
  assert.match(ch('tasks', 'lint').stderr, new RegExp(`epic ${id} has neither auto nor no-auto`));
  const refused = ch('tasks', 'update', id, '--waiting-on', 'Tal: merge PR #12?');
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--merge-pr/);
});

test('a waiting-on line pointing Tal at a check is refused (FRO2683)', () => {
  assert.match(bareWaitError('Tal: frog pitch pick on X1 check (AB2678: reply low, lower, or none)'), /--link-check/);
  assert.match(bareWaitError('Tal: the pitch choice (the AB2678 check on AB1018)'), /--link-check/);
  assert.match(bareWaitError('Tal: answer check 13'), /--link-check/);
  assert.equal(bareWaitError('Tal: check your inbox for the store email'), '');
  assert.equal(bareWaitError('Claude: run check 2 on AB1'), '');
});

test('a waiting-on line naming a design board needs the board link (FRO2792)', () => {
  assert.match(bareWaitError("Tal: pick on AB1's design board (where the lanes go)"), /claude\.ai\/artifact/);
  assert.equal(bareWaitError('Tal: pick on the design board https://claude.ai/artifact/Synthetic1'), '');
  assert.equal(bareWaitError('Claude: redraw the design board'), '');
});

test('a linked check with something to play counts as the thing a heard question judges (FRO2683)', () => {
  const ask = extra => addAsk({ id: 'A1' }, {
    text: 'Which sounds most like a frog?', options: ['A: low', 'B: lower'],
    details: 'Frog pitch card: play each named clip and pick one; the next round starts from it.', ...extra,
  });
  const checkRefs = [{ id: 'A9', text: 'A1: frog pitch' }];
  assert.throws(() => ask({}), /thing to judge/);
  assert.throws(() => ask({ checkRefs }), /thing to judge/);
  assert.equal(ask({ checkRefs, linkedMedia: true }).state, 'open');
});
