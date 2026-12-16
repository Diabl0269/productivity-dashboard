/**
 * cli/test/ask-build-app.test.js
 * A merge question's Open project opens the branch build: `ask --build-app` stores and registers it, a
 * frontend merge ask with a project and no build is refused, a linked held check's build is taken, and the
 * dashboard keeps the field through load/save, card merging and askHeld. Synthetic data, every gate on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addAsk, askErrors, cleanAsks, groupAsks, taskAsks } from '../../shared/asks.js';
import { askHeld } from '../../dashboard/js/held-pr-ui.js';
import { pickReviewApp } from '../lib/evidence.js';

const CH = fileURLToPath(new URL('../../ch', import.meta.url));
const PR = 'https://github.com/example/demo/pull/7';
const DETAILS = 'The Mixer panel on the demo branch: open the project and press Play, then say merge or not.';
const APP = '/w/fro12-short/build/Demo.app';

function makeHome(tasks) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-ask-app-'));
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify({ version: 1, meta: {}, sections: [{ id: 'todo', title: 'Todo', tasks: tasks.map(t => ({ priority: 'medium', subtasks: [], ...t })) }, { id: 'done', title: 'Done', tasks: [] }] }));
  fs.mkdirSync(path.join(home, 'evidence', 'T', 'p.agsproj'), { recursive: true });
  fs.writeFileSync(path.join(home, 'evidence', 'T', 'v.mp4'), 'x');
  const app = path.join(home, 'wt', 'fro12-short', 'Demo.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  return { home, app };
}
function ch(home, ...args) {
  const env = { ...process.env, CH_HOME: home };
  delete env.CH_NO_CHECK_PROJECT_GATE;
  return spawnSync(process.execPath, [CH, 'tasks', ...args], { env, encoding: 'utf8' });
}
const ticket = (home, id) => JSON.parse(ch(home, 'get', id, '--json').stdout);
const config = home => { try { return JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')); } catch { return {}; } };
const fro = (extra = {}) => ({ id: 'FRO12', title: 'Demo mixer', project: 'frontend', checked: false, ...extra });
const MERGE = ['ask', 'FRO12', 'Merge it?', '--merge-pr', PR, '--details', DETAILS, '--video', 'T/v.mp4', '--project', 'T/p.agsproj'];

test('a frontend merge ask with a project and no --build-app is refused and nothing is written', () => {
  const { home } = makeHome([fro()]);
  const r = ch(home, ...MERGE);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Build the branch.*--build-app/s);
  assert.equal(ticket(home, 'FRO12').asks, undefined);
  assert.equal(config(home).reviewProjectApps, undefined);
});

test('--build-app is stored on the ask and registered in config.json', () => {
  const { home, app } = makeHome([fro()]);
  const r = ch(home, ...MERGE, '--build-app', app);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(ticket(home, 'FRO12').asks[0].buildApp, app);
  assert.deepEqual(config(home).reviewProjectApps, [app]);
});

test('--build-app needs --merge-pr and an existing .app; a refused ask registers nothing', () => {
  const { home, app } = makeHome([fro()]);
  const noMerge = ch(home, 'ask', 'FRO12', 'Which default?', '--details', DETAILS, '--build-app', app);
  assert.notEqual(noMerge.status, 0);
  assert.match(noMerge.stderr, /--build-app goes with --merge-pr/);
  const bad = ch(home, ...MERGE, '--build-app', path.join(home, 'nope.app'));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /existing \.app bundle/);
  const noClip = ch(home, 'ask', 'FRO12', 'Merge it?', '--merge-pr', PR, '--details', DETAILS, '--build-app', app);
  assert.notEqual(noClip.status, 0);
  assert.equal(config(home).reviewProjectApps, undefined);
});

test('a linked held check on the same PR lends its build instead of a refusal', () => {
  const check = { text: 'Try on branch feat/FRO12-long-name: press Play in the Mixer panel', checked: false, heldPr: { pr: PR, branch: 'feat/FRO12-long-name', buildApp: APP } };
  const { home } = makeHome([fro({ checks: [check] })]);
  const r = ch(home, ...MERGE, '--same-judgement');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(ticket(home, 'FRO12').asks[0].buildApp, APP);
});

test('no --build-app needed off the desktop app, or with no project to open', () => {
  const { home } = makeHome([fro({ id: 'WEB1', project: 'website' }), fro()]);
  const web = ch(home, 'ask', 'WEB1', ...MERGE.slice(2));
  assert.equal(web.status, 0, web.stderr);
  const bare = ch(home, 'ask', 'FRO12', 'Merge it?', '--merge-pr', PR, '--details', DETAILS, '--no-media', 'a CI-only change');
  assert.equal(bare.status, 0, bare.stderr);
});

test('buildApp survives validation, the dashboard load/save filter and card merging, and askHeld uses it', () => {
  const task = { id: 'FRO12' };
  addAsk(task, { text: 'Merge it?', mergePr: PR, details: DETAILS, noMedia: 'unit test', buildApp: APP });
  assert.deepEqual(askErrors(task, 'T'), []);
  assert.match(askErrors({ asks: [{ ...task.asks[0], buildApp: 3 }] }, 'T')[0], /buildApp/);
  assert.equal(cleanAsks(task).asks[0].buildApp, APP);
  assert.throws(() => addAsk({ id: 'X1' }, { text: 'Which one?', details: DETAILS, buildApp: APP }), /--merge-pr/);
  const rows = taskAsks(task).map(r => ({ ...r, id: 'FRO12' }));
  const older = { id: 'FRO13', key: '1', kind: 'ask', text: 'Merge it?' };
  assert.equal(groupAsks([older, ...rows])[0].buildApp, APP, 'merged card keeps it');
  const other = { id: 'FRO14', key: '1', kind: 'merge', text: 'Merge it?', mergePr: 'https://github.com/example/demo/pull/8' };
  assert.equal(groupAsks([other, ...rows])[0].buildApp, undefined, 'never another PR\'s build');
  assert.equal(askHeld(rows[0], []).buildApp, APP);
  const checks = [{ heldPr: { pr: PR, branch: 'feat/x', buildApp: '/w/old/Demo.app' } }];
  assert.deepEqual(askHeld(rows[0], checks), { pr: PR, branch: 'feat/x', buildApp: APP });
});

test('pickReviewApp: the named build wins even when the branch lookup gave nothing', () => {
  const { home, app } = makeHome([]);
  const newer = path.join(home, 'main', 'Demo.app');
  fs.mkdirSync(path.join(newer, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(newer, 'Contents', 'MacOS', 'x'), 'x');
  fs.writeFileSync(path.join(app, 'Contents', 'MacOS', 'x'), 'x');
  const old = new Date(Date.now() - 86400000);
  fs.utimesSync(path.join(app, 'Contents', 'MacOS', 'x'), old, old);
  assert.equal(pickReviewApp([app, newer], '', app).app, app);
  assert.equal(pickReviewApp([app, newer], '').app, newer);
});
