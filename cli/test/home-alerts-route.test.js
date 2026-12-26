/** GET /api/home/alerts (MAR137): only files the config names, plain words for every bad one. Temp folders only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import alertsRoute, { MAX_ALERT_BYTES } from '../../server/home/alerts-route.js';
import serviceEditRoute from '../../server/home/service-edit-route.js';
import automationEditRoute from '../../server/home/automation-edit-route.js';
import automationDefaultsRoute from '../../server/home/automation-defaults-route.js';
import { syncState, clearSyncCache, SYNC_CACHE_MS } from '../../server/home/sync-check.js';
import { savablePath } from '../../server/local-auth.js';
import { homeRoutes } from '../../server/home-routes.js';

const FILE = { version: 1, sources: { mail: { name: 'Mail', connected: true, ok: true, items: [] } } };

function setup({ file = JSON.stringify(FILE), alerts } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-route-'));
  fs.mkdirSync(path.join(dir, 'docs'));
  if (file !== null) fs.writeFileSync(path.join(dir, 'docs', 'replies.json'), file);
  const home = path.join(dir, 'home.config.json');
  fs.writeFileSync(home, JSON.stringify({ version: 1, groups: [], alerts: alerts ?? [{ id: 'replies', type: 'reply-file', path: 'docs/replies.json' }] }));
  const data = path.join(dir, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ home: { bakery: home } }));
  return { dir, data };
}
const GET = (s, query = '?project=bakery') => alertsRoute.handle({ url: new URL(`http://x/api/home/alerts${query}`), deps: { dataRoot: s.data } });

test('the route table lists GET /api/home/alerts', () => {
  assert.ok(homeRoutes().some(r => r.method === 'GET' && r.path === '/api/home/alerts'));
});

test('a file named relative to the config is read and parsed', async () => {
  const { body } = await GET(setup());
  assert.equal(body.project, 'bakery');
  assert.equal(body.alerts[0].id, 'replies');
  assert.deepEqual(body.sources, [{ id: 'replies', file: FILE, error: null }]);
});

test('"~/" is the home folder', async () => {
  const s = setup({ alerts: [{ id: 'replies', type: 'reply-file', path: '~/docs/replies.json' }] });
  const was = process.env.HOME;
  process.env.HOME = s.dir;
  try { assert.deepEqual((await GET(s)).body.sources[0].file, FILE); } finally { process.env.HOME = was; }
});

test('the request cannot name a path', async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.dir, 'other.json'), '{"secret":true}');
  const { body } = await GET(s, `?project=bakery&path=${encodeURIComponent(path.join(s.dir, 'other.json'))}&id=x&file=other.json`);
  assert.deepEqual(body.sources.map(x => x.id), ['replies']);
  assert.ok(!JSON.stringify(body).includes('secret'));
  await assert.rejects(() => GET(s, '?project=..%2Fetc'), e => e.status === 400);
  assert.deepEqual((await GET(s, '?project=nobody')).body.sources, []);
});

test('missing, too big, invalid JSON and a folder are plain words, not a failed request', async () => {
  const error = async opts => (await GET(setup(opts))).body.sources[0].error;
  assert.match(await error({ file: null }), /is missing/);
  assert.match(await error({ file: 'x'.repeat(MAX_ALERT_BYTES + 1) }), /larger than 1 MB/);
  assert.match(await error({ file: '{nope' }), /not valid JSON/);
  const s = setup({ file: null });
  fs.mkdirSync(path.join(s.dir, 'docs', 'replies.json'));
  assert.match((await GET(s)).body.sources[0].error, /not a regular \.json file/);
});

// ---- BAC334: the sync-check source runs a script; only its JSON counts ----

/** A fake check: prints what `state.txt` beside it says. */
const FAKE = `import sys, time
from pathlib import Path
here = Path(__file__).parent
mode = (here / "state.txt").read_text().strip()
runs = here / "runs.txt"
runs.write_text(runs.read_text() + " ".join(sys.argv[1:]) + "\\n" if runs.exists() else " ".join(sys.argv[1:]) + "\\n")
if mode == "drift": print('{"inSync": false, "problems": ["a.py differs"]}'); sys.exit(1)
if mode == "sync": print('{"inSync": true, "problems": []}'); sys.exit(1)
if mode == "slow": time.sleep(5)
if mode == "shape": print('{"inSync": "no"}'); sys.exit(0)
if mode == "boom": raise RuntimeError("boom")
`;

function fake(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-check-'));
  const script = path.join(dir, 'check.py');
  fs.writeFileSync(script, FAKE);
  fs.writeFileSync(path.join(dir, 'state.txt'), mode);
  return { dir, script, runs: () => fs.readFileSync(path.join(dir, 'runs.txt'), 'utf8').trim().split('\n'), set: m => fs.writeFileSync(path.join(dir, 'state.txt'), m) };
}

test('BAC334: the printed JSON decides, whatever the exit code; anything else is unknown', async () => {
  clearSyncCache();
  for (const [mode, state] of [['drift', 'drift'], ['sync', 'in-sync'], ['shape', 'unknown'], ['boom', 'unknown'], ['silent', 'unknown']]) {
    assert.equal((await syncState(fake(mode).script)).state, state, mode);
  }
  assert.equal((await syncState(path.join(os.tmpdir(), 'no-such-check.py'))).state, 'unknown');
  const slow = await syncState(fake('slow').script, { timeoutMs: 300 });
  assert.deepEqual([slow.state, /too long/.test(slow.why)], ['unknown', true]);
});

test('BAC334: one run at a time, reused for under a minute, then run again', async () => {
  clearSyncCache();
  const f = fake('drift');
  let now = 1000;
  const at = () => now;
  const both = await Promise.all([syncState(f.script, { now: at }), syncState(f.script, { now: at })]);
  assert.deepEqual(both.map(x => x.state), ['drift', 'drift']);
  f.set('sync');
  assert.equal((await syncState(f.script, { now: at })).state, 'drift');
  assert.deepEqual(f.runs(), ['--check --json']);
  assert.ok(SYNC_CACHE_MS <= 60000);
  now += SYNC_CACHE_MS;
  assert.equal((await syncState(f.script, { now: at })).state, 'in-sync');
});

test('BAC334: the route runs a script named relative to the config', async () => {
  clearSyncCache();
  const s = setup({ alerts: [{ id: 'hooks', type: 'sync-check', label: 'Timers', script: 'docs/check.py', command: 'python3 docs/install.py' }] });
  fs.writeFileSync(path.join(s.dir, 'docs', 'check.py'), 'print(\'{"inSync": false, "problems": []}\')\n');
  const { body } = await GET(s);
  assert.deepEqual(body.sources, [{ id: 'hooks', sync: { state: 'drift', why: null }, error: null }]);
});

test('BAC334: no HTTP route can write alerts (a config-chosen script runs on this machine)', async () => {
  const alerts = [{ id: 'replies', type: 'reply-file', path: 'docs/replies.json' }];
  const s = setup({ alerts });
  const home = path.join(s.dir, 'home.config.json');
  const raw = JSON.parse(fs.readFileSync(home, 'utf8'));
  raw.services = [{ id: 'mail', name: 'Mail' }];
  raw.automations = [{ id: 'job', name: 'Job', kind: 'manual' }];
  fs.writeFileSync(home, JSON.stringify(raw));
  const evil = [{ id: 'x', type: 'sync-check', script: '/x.py', command: 'x', label: 'x' }];
  const put = (route, body) => route.handle({
    req: { headers: { 'content-type': 'application/json' } }, url: new URL('http://x/y?project=bakery'),
    deps: { dataRoot: s.data, root: s.dir, readBody: async () => JSON.stringify(body) },
  });
  await put(serviceEditRoute, { id: 'mail', description: 'd', alerts: evil }).catch(() => {});
  await put(automationEditRoute, { id: 'job', description: 'd', alerts: evil }).catch(() => {});
  await put(automationDefaultsRoute, { alerts: evil }).catch(() => {});
  assert.deepEqual(JSON.parse(fs.readFileSync(home, 'utf8')).alerts, alerts);
  for (const p of ['home.config.json', 'memory/home.config.json', '../home.config.json']) assert.equal(savablePath(p), false, p);
});

test('PRO241: the route lists waiting lines from the whole tracker, with or without alerts configured, once each', async () => {
  const s = setup({ alerts: [] });
  const t = (id, extra) => ({ id, title: id, checked: true, priority: 'medium', type: 'task', subtasks: [], project: 'productivity', created: '2026-01-01', updated: '2026-01-01', ...extra });
  const result = { at: '2026-12-22T00:00:00Z', shipped: ['x'], left: ['Tal runs the oven'] };
  fs.writeFileSync(path.join(s.data, 'tasks.json'), JSON.stringify({ version: 1, meta: {}, sections: [{ id: 'done', name: 'Done', tasks: [t('T1', { result })] }] }));
  const want = [{ id: 'T1', field: 'left', n: 1, line: 'Tal runs the oven' }];
  assert.deepEqual((await GET(s)).body.waits, want);
  assert.deepEqual((await GET(s)).body.waits, want);
  assert.deepEqual((await GET(s, '?project=nobody')).body.waits, want);
  // The kept answer is dropped when the tracker changes.
  fs.writeFileSync(path.join(s.data, 'tasks.json'), JSON.stringify({ version: 1, meta: {}, sections: [{ id: 'done', name: 'Done', tasks: [t('T1', { result: { ...result, left: ['Tal runs the oven', 'Tal pastes the key'] } })] }] }));
  assert.equal((await GET(s)).body.waits.length, 2);
  assert.deepEqual((await GET(setup())).body.waits, []);
});
