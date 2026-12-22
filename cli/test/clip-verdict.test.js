/**
 * cli/test/clip-verdict.test.js
 * FRO2979: a listening check is refused until its clips carry a passing judge verdict or a measured number.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { measuredError } from '../lib/clip-verdict.js';

const CH_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const ticket = { id: 'FRO9', title: 'Sound ticket', checked: false, priority: 'medium', created: '2026-11-01', updated: null, project: 'frontend', subtasks: [] };

function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-verdict-'));
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify({ version: 1, sections: [
    { id: 'todo', name: 'Todo', tasks: [] }, { id: 'in-progress', name: 'In Progress', tasks: [ticket] },
    { id: 'review', name: 'Ready for review', tasks: [] }, { id: 'done', name: 'Done', tasks: [] }] }));
  fs.mkdirSync(path.join(home, 'evidence/T/song.agsproj'), { recursive: true });
  for (const n of ['before', 'after']) fs.writeFileSync(path.join(home, `evidence/T/${n}.mp3`), n);
  return home;
}
function verdict(home, name, v, bytes = name) {
  fs.writeFileSync(path.join(home, `evidence/T/${name}.mp3.verdict.json`),
    JSON.stringify({ verdict: v, reason: 'two octaves brighter', by: 'opus', sha256: crypto.createHash('sha256').update(bytes).digest('hex') }));
}
const CLIPS = ['--check-audio', '1=before=T/before.mp3', '--check-audio', '1=after=T/after.mp3'];
const REVIEW = ['tasks', 'review', 'FRO9', '--shipped', 's', '--check', 'Listen for the lead: does it open more in after than in before?', ...CLIPS, '--check-project', '1=T/song.agsproj'];
function run(home, args) {
  const env = { ...process.env, CH_HOME: home };
  delete env.CH_NO_CHECK_PROJECT_GATE;
  delete env.CH_NO_CLIP_VERDICT_GATE;
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env, encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr || '' };
}
const taskOf = home => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections.flatMap(s => s.tasks).find(t => t.id === 'FRO9');

test('no verdict and no number: refused, both clips named', () => {
  const r = run(makeHome(), REVIEW);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /"before" has no verdict, "after" has no verdict/);
});

test('a pass beside every clip goes through and its reason lands in the result', () => {
  const home = makeHome();
  for (const n of ['before', 'after']) verdict(home, n, 'pass');
  const r = run(home, REVIEW);
  assert.equal(r.status, 0, r.stderr);
  assert.match(taskOf(home).result.tests.join('\n'), /Clip judge \(opus, from measurements, not by ear\).*pass\. two octaves brighter/);
});

test('a fail is refused, also with a measured number', () => {
  const home = makeHome();
  verdict(home, 'before', 'pass');
  verdict(home, 'after', 'fail');
  const r = run(home, [...REVIEW, '--check-measured', '1=brightness 0.9 to 3.4 kHz']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /judge failed "after"/);
});

test('a clip rendered again after its verdict needs a new one', () => {
  const home = makeHome();
  verdict(home, 'before', 'pass');
  verdict(home, 'after', 'pass', 'older bytes');
  assert.match(run(home, REVIEW).stderr, /earlier render/);
});

test('a measured number is enough and is recorded; words without a number are not', () => {
  const home = makeHome();
  const r = run(home, [...REVIEW, '--check-measured', '1=brightness 0.9 to 3.4 kHz over four bars']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(taskOf(home).result.tests.join('\n'), /Measured before the listening check.*3\.4 kHz/);
  assert.match(measuredError('it sounds much brighter now'), /the number/);
});

test('clips attached later with update meet the same rule', () => {
  const home = makeHome();
  assert.equal(run(home, ['tasks', 'update', 'FRO9', '--add-check', 'In the Timeline, listen for the lead: brighter in after than in before?']).status, 0);
  assert.match(run(home, ['tasks', 'update', 'FRO9', ...CLIPS]).stderr, /nobody judged yet/);
  assert.equal(run(home, ['tasks', 'update', 'FRO9', ...CLIPS, '--check-measured', '1=brightness 0.9 to 3.4 kHz']).status, 0);
});
