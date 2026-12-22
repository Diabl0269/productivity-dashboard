/**
 * cli/test/cloud-inbox-tick.test.js: scripts/cloud-inbox-tick.mjs against a throwaway bare origin,
 * checkout and CH_HOME (never the real ones).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(__dirname, '../../scripts/cloud-inbox-tick.mjs');
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] });

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-inbox-'));
  const [origin, cloud, checkout, home] = ['origin.git', 'cloud', 'checkout', 'home'].map((n) => path.join(tmp, n));
  fs.mkdirSync(home);
  fs.copyFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), path.join(home, 'tasks.json'));
  execFileSync('git', ['init', '--quiet', '--bare', origin]);
  execFileSync('git', ['clone', '--quiet', origin, cloud], { stdio: 'ignore' });
  git(cloud, 'checkout', '--quiet', '-b', 'cloud-inbox');
  fs.mkdirSync(path.join(cloud, 'inbox'));
  fs.writeFileSync(path.join(cloud, 'inbox/.keep'), '');
  git(cloud, 'add', '-A');
  git(cloud, 'commit', '--quiet', '-m', 'init');
  git(cloud, 'push', '--quiet', 'origin', 'cloud-inbox');
  execFileSync('git', ['clone', '--quiet', '--branch', 'cloud-inbox', origin, checkout]);

  const env = { ...GIT_ENV, CH_HOME: home, CLOUD_INBOX_DIR: checkout, CLOUD_INBOX_LOG: path.join(tmp, 'log'), CLOUD_INBOX_QUIET: '1' };
  delete env.CH_BIN;
  const tick = () => {
    const r = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const file = (opId, argv) => {
    git(cloud, 'pull', '--quiet', '--rebase', 'origin', 'cloud-inbox');
    fs.mkdirSync(path.join(cloud, 'inbox'), { recursive: true });
    fs.writeFileSync(path.join(cloud, 'inbox', `${opId}.json`), JSON.stringify({ opId, argv }));
    git(cloud, 'add', '-A');
    git(cloud, 'commit', '--quiet', '-m', opId);
    git(cloud, 'push', '--quiet', 'origin', 'cloud-inbox');
  };
  const titles = () => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections.flatMap((s) => s.tasks);
  const head = () => git(origin, 'rev-parse', 'cloud-inbox').trim();
  const onOrigin = () => git(origin, 'ls-tree', '-r', '--name-only', 'cloud-inbox').split('\n');
  return { tmp, origin, checkout, home, env, tick, file, titles, head, onOrigin };
}

const add = (title) => ['add', '--no-check-line', 'test fixture', '--no-project', title];

test('applies each proposal once, resolves $ref, then stays quiet', () => {
  const t = setup();
  t.file('001', add('From the cloud'));
  t.file('002', ['update', '$ref:001', '--priority', 'low']);
  t.tick();
  const made = t.titles().filter((x) => x.title === 'From the cloud');
  assert.equal(made.length, 1);
  assert.equal(made[0].priority, 'low');
  assert.ok(t.onOrigin().includes('inbox/processed/001.json'));
  assert.ok(!t.onOrigin().includes('inbox/001.json'));

  const before = t.head();
  const logged = fs.readFileSync(t.env.CLOUD_INBOX_LOG, 'utf8');
  t.tick();
  t.tick();
  assert.equal(t.head(), before, 'nothing new: no commit, no push');
  assert.equal(fs.readFileSync(t.env.CLOUD_INBOX_LOG, 'utf8'), logged);
});

test('a rejected push does not apply the command again', () => {
  const t = setup();
  t.file('001', add('Only once'));
  const hook = path.join(t.origin, 'hooks/pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  t.tick();
  assert.ok(t.onOrigin().includes('inbox/001.json'), 'push was rejected');
  fs.rmSync(hook);
  t.tick();
  assert.equal(t.titles().filter((x) => x.title === 'Only once').length, 1);
  assert.ok(t.onOrigin().includes('inbox/processed/001.json'));
});

test('a command that was running when the tick died is parked, not re-run', () => {
  const t = setup();
  t.file('001', add('Maybe applied'));
  fs.writeFileSync(path.join(t.home, 'cloud-inbox-applied.jsonl'), JSON.stringify({ file: '001.json', opId: '001', status: 'started' }) + '\n');
  t.tick();
  assert.equal(t.titles().filter((x) => x.title === 'Maybe applied').length, 0);
  assert.ok(t.onOrigin().includes('inbox/failed/001.json'));
});

test('a bad command is parked under failed/ and the rest still apply', () => {
  const t = setup();
  t.file('001', ['move', 'NOPE999', 'done']);
  t.file('002', add('Still applied'));
  t.tick();
  assert.ok(t.onOrigin().includes('inbox/failed/001.json'));
  assert.equal(t.titles().filter((x) => x.title === 'Still applied').length, 1);
});

test('an unreachable remote exits 0, and a live lock is respected', () => {
  const t = setup();
  git(t.checkout, 'remote', 'set-url', 'origin', path.join(t.tmp, 'missing.git'));
  t.tick();
  assert.match(fs.readFileSync(t.env.CLOUD_INBOX_LOG, 'utf8'), /FAILED \(1 in a row\)/);

  git(t.checkout, 'remote', 'set-url', 'origin', t.origin);
  t.file('001', add('Locked out'));
  fs.writeFileSync(path.join(t.home, 'cloud-inbox.lock'), String(process.pid));
  t.tick();
  assert.equal(t.titles().filter((x) => x.title === 'Locked out').length, 0);
  fs.writeFileSync(path.join(t.home, 'cloud-inbox.lock'), '999999999');
  t.tick();
  assert.equal(t.titles().filter((x) => x.title === 'Locked out').length, 1, 'stale lock is taken over');
  assert.match(fs.readFileSync(t.env.CLOUD_INBOX_LOG, 'utf8').trim().split('\n').at(-1), /applied 1|recovered after 1 failed run/);
  assert.match(fs.readFileSync(t.env.CLOUD_INBOX_LOG, 'utf8'), /recovered after 1 failed run/);
});
