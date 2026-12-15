/**
 * cli/test/review-proven.test.js
 * PRO33: a review result carries `proven` (how it was proven for real) and `kinds` (bug kinds checked);
 * a ui/audio ticket reviewed with neither `proven` nor `unverified` gets a warning (never a refusal).
 * Synthetic data only, throwaway CH_HOME.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { normalizeResult, resultLines, rollUpIntoEpic } from '../../shared/review.js';
import { proofLineMissing } from '../../shared/proof-gate.js';
import { validateTasksDoc } from '../lib/schema.js';

process.env.CH_NO_CHECK_PROJECT_GATE = '1';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');

test('normalizeResult keeps proven and kinds; resultLines prints them; old results are unchanged', () => {
  const r = normalizeResult({ shipped: ['a'], proven: ['clicked the fader in the app'], kinds: 'teardown-reentry' });
  assert.deepEqual(r.proven, ['clicked the fader in the app']);
  assert.deepEqual(r.kinds, ['teardown-reentry']);
  assert.deepEqual(resultLines(r), ['Shipped: a', 'Proven by: clicked the fader in the app', 'Bug kind: teardown-reentry', 'CI: all passed']);
  const old = normalizeResult({ shipped: ['a'] });
  assert.equal('proven' in old, false);
  assert.equal('kinds' in old, false);
  assert.deepEqual(resultLines(old), ['Shipped: a', 'CI: all passed']);
  assert.throws(() => normalizeResult({ shipped: ['a'], proven: [3] }), /proven/);
});

test('rollUpIntoEpic copies proven and kinds prefixed with the child id', () => {
  const doc = { sections: [{ id: 'in-progress', tasks: [
    { id: 'E1', type: 'epic', title: 'e' },
    { id: 'C1', type: 'task', title: 'c', parentId: 'E1', result: { at: '2026-01-01T00:00:00Z', shipped: ['s'], proven: ['frames checked'], kinds: ['k1'], ci: 'all passed' } },
  ] }, { id: 'review', tasks: [] }, { id: 'done', tasks: [] }] };
  rollUpIntoEpic(doc, doc.sections[0].tasks[1], ['look']);
  const res = doc.sections[0].tasks[0].result;
  assert.deepEqual(res.proven, ['C1: frames checked']);
  assert.deepEqual(res.kinds, ['C1: k1']);
});

test('proofLineMissing: ui/audio label (own or epic), audio in label or title; proven or unverified clears it', () => {
  const bare = { shipped: ['a'] };
  assert.equal(proofLineMissing({ labels: ['ui'] }, null, bare), true);
  assert.equal(proofLineMissing({ labels: [] }, { labels: ['audio'] }, bare), true);
  assert.equal(proofLineMissing({ labels: [], title: 'Fix audio dropout' }, null, bare), true);
  assert.equal(proofLineMissing({ labels: ['audio-engine'] }, null, bare), true);
  assert.equal(proofLineMissing({ labels: ['ui'] }, null, { ...bare, proven: ['x'] }), false);
  assert.equal(proofLineMissing({ labels: ['ui'] }, null, { ...bare, unverified: ['taste: y'] }), false);
  assert.equal(proofLineMissing({ labels: ['cli'], title: 'Rename flag' }, null, bare), false);
  assert.equal(proofLineMissing({ labels: ['ui'] }, null, null), false);
});

function makeHome(labels, title) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-proven-test-'));
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), 'utf8'));
  for (const s of doc.sections) for (const t of s.tasks) for (const st of t.subtasks || []) st.checked = true;
  const t1 = doc.sections.flatMap(s => s.tasks).find(t => t.id === 'T1');
  t1.labels = labels;
  if (title) t1.title = title;
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  fs.mkdirSync(path.join(home, 'evidence', 'T1'), { recursive: true });
  fs.writeFileSync(path.join(home, 'evidence', 'T1', 'shot.png'), 'PNG');
  return home;
}
const run = (args, home) => {
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env: { ...process.env, CH_HOME: home }, encoding: 'utf8' });
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? 2 };
};
const readDoc = (home) => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'));
const taskOf = (home, id) => readDoc(home).sections.flatMap(s => s.tasks).find(t => t.id === id);
const base = ['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Drag the fader: the meter follows'];

test('ch tasks review: ui ticket with evidence but no proven/unverified warns and still succeeds', () => {
  const home = makeHome(['ui']);
  const r = run([...base, '--evidence', 'T1/shot.png'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning: T1: no "Proven by" line/);
});

test('ch tasks review: --proven and --kinds/--kind are stored, repeatable, and silence the warning', () => {
  const home = makeHome(['ui']);
  const r = run([...base, '--evidence', 'T1/shot.png', '--proven', 'clicked it in the app', '--proven', 'frames checked',
    '--kinds', 'teardown-reentry', '--kind', 'edit-destroys-caller'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /warning/);
  const t = taskOf(home, 'T1');
  assert.deepEqual(t.result.proven, ['clicked it in the app', 'frames checked']);
  assert.deepEqual(t.result.kinds, ['teardown-reentry', 'edit-destroys-caller']);
  assert.deepEqual(validateTasksDoc(readDoc(home)).errors || [], []);
  const get = run(['tasks', 'get', 'T1'], home).stdout;
  assert.match(get, /Proven by: clicked it in the app/);
  assert.match(get, /Bug kind: teardown-reentry/);
});

test('ch tasks review: --result-json carries proven and kinds', () => {
  const home = makeHome(['ui']);
  const r = run(['tasks', 'review', 'T1', '--check', 'Drag the fader: the meter follows', '--evidence', 'T1/shot.png',
    '--result-json', JSON.stringify({ shipped: ['a'], proven: ['audio rendered and measured'], kinds: ['k'] })], home);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /warning/);
  assert.deepEqual(taskOf(home, 'T1').result.proven, ['audio rendered and measured']);
  assert.deepEqual(taskOf(home, 'T1').result.kinds, ['k']);
});

test('ch tasks review: an unverified line also silences the warning; an audio title warns; a plain ticket does not', () => {
  let home = makeHome(['ui']);
  let r = run([...base, '--unverified', 'taste: does it feel smooth'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /warning/);
  home = makeHome([], 'Fix audio dropout');
  r = run(base, home);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning: T1/);
  home = makeHome(['cli'], 'Rename a flag');
  r = run(base, home);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /warning/);
});
