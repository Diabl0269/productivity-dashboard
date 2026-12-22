import { reasonFor } from '../../shared/home-status-words.js';
import { normAutomations } from '../../shared/home-config-runs.js';
/**
 * PRO222 (bug kind: unexplained-status): no row reads "unknown" or a bare gap for a reason the config could fix. The
 * network and gh readers keep their last good reading, "never run" is its own state, and a status page is read for what it
 * says. Fake `gh` and `launchctl` on PATH, a loopback web server; synthetic bakery data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { readStatus, readEntryStatus, joinStatus, clearGhCache } from '../lib/automation-status.js';
import { healthState } from '../../shared/home-config-runs.js';
import { normalizeHomeConfig } from '../../shared/home-config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ch-unexplained-'));
const MIN = 60e3;

async function withFakeBin(bins, fn) {
  const dir = tmp();
  const set = (name, script) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  for (const [name, script] of Object.entries(bins)) set(name, script);
  const old = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${old}`;
  clearGhCache();
  try { return await fn(set, dir); } finally { process.env.PATH = old; clearGhCache(); }
}

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  clearGhCache();
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); clearGhCache(); }
}

const run = (conclusion, createdAt) => JSON.stringify([{ status: 'completed', conclusion, createdAt, url: 'u', displayTitle: 'Fix the oven', headSha: 'abc1234def', headBranch: 'main', databaseId: 7 }]);
const GH = { type: 'gh-workflow', repo: 'o/r', workflow: 'Bake' };

test('gh-workflow: when gh errors or hangs, the last good reading stays and says its age; maxAgeMin still applies', async () => {
  const now = Date.now();
  await withFakeBin({ gh: `echo '${run('success', new Date(now - 30 * MIN).toISOString())}'` }, async (set) => {
    const good = await readStatus({ ...GH, maxAgeMin: 60 }, { ttlMs: 0, now });
    assert.equal(good.ok, true);
    set('gh', 'echo "HTTP 502" >&2; exit 1');
    const errored = await readStatus({ ...GH, maxAgeMin: 60 }, { ttlMs: 0, now: now + 4 * MIN });
    assert.equal(errored.ok, true);
    assert.equal(errored.late, false);
    assert.equal(errored.detail, `gh did not answer (HTTP 502); reading from 4 min ago: ${good.detail}`);
    set('gh', 'exec sleep 5');
    const hung = await readStatus({ ...GH, maxAgeMin: 60 }, { ttlMs: 0, now: now + 45 * MIN, timeout: 3000 });
    assert.equal(hung.ok, true);
    assert.equal(hung.late, true, 'an old reading still goes late');
    assert.match(hung.detail, /^gh did not answer \(no answer [^)]*\); reading from 45 min ago: success/);
    assert.equal(hung.detail.match(/reading from/g).length, 1, 'a kept reading is never kept again');
    const other = await readStatus({ ...GH, workflow: 'Other' }, { ttlMs: 0, timeout: 3000 });
    assert.equal(healthState(joinStatus([other])), 'unknown', 'nothing to keep for another workflow');
  });
});

test('gh-workflow: a slow failed-job lookup does not hide a new failure behind the old green reading', async () => {
  await withFakeBin({ gh: `echo '${run('success', '2026-06-15T09:00:00Z')}'` }, async (set) => {
    assert.equal((await readStatus(GH, { ttlMs: 0 })).ok, true);
    set('gh', `case "$1 $2" in "run list") echo '${run('failure', '2026-06-15T10:00:00Z')}' ;; *) exec sleep 30 ;; esac`);
    assert.equal((await readStatus(GH, { ttlMs: 0, timeout: 10000 })).ok, false); // wide margin: the machine may be busy
  });
});

test('never run: a workflow with no runs and a LaunchAgent not run since login say so; a missing file does not', async () => {
  const launchd = state => `printf 'x = {\\n\\tstate = ${state}\\n\\tlast exit code = (never exited)\\n}\\n'`;
  await withFakeBin({ gh: "echo '[]'", launchctl: launchd('waiting') }, async (set) => {
    const gh = await readEntryStatus({ status: [GH] });
    assert.equal(healthState(gh), 'neverRun');
    assert.equal(gh.sinceLogin, undefined);
    const job = { status: [{ type: 'launchctl', label: 'com.example.oven' }] };
    const idle = await readEntryStatus(job);
    assert.equal(healthState(idle), 'neverRun');
    assert.equal(idle.sinceLogin, true);
    assert.match(idle.detail, /^not run since login/);
    set('launchctl', launchd('running'));
    assert.equal(healthState(await readEntryStatus(job)), 'ok', 'a first run in progress');
  });
  const gone = await readEntryStatus({ status: [{ type: 'json-file', path: 'gone.json' }] }, { baseDir: tmp() });
  assert.equal(healthState(gone), 'unknown');
  const ran = { ok: null, late: false, lastRun: '2026-06-15T09:00:00Z' };
  assert.equal(healthState(joinStatus([{ ok: null, late: false, lastRun: null, neverRun: true }, ran])), 'ok');
});

test('statuspage: the indicator decides; a page that cannot be read is never an outage', async () => {
  let answer = { code: 200, body: '' };
  const seen = [];
  await withServer((req, res) => {
    seen.push(req.url);
    assert.equal(req.headers.authorization, undefined);
    res.writeHead(answer.code);
    res.end(answer.body);
  }, async (base) => {
    const src = { type: 'statuspage', url: `${base}/` };
    const read = () => readStatus(src, { ttlMs: 0 });
    const say = indicator => { answer = { code: 200, body: JSON.stringify({ page: { updated_at: '2020-01-01T00:00:00Z' }, status: { indicator } }) }; };
    for (const [indicator, state, detail] of [['none', 'ok', /no outage/], ['minor', 'ok', /minor incident/], ['maintenance', 'ok', /maintenance/], ['major', 'failed', /major outage/], ['critical', 'failed', /critical outage/]]) {
      say(indicator);
      const r = await read();
      assert.equal(healthState(joinStatus([r])), state, indicator);
      assert.match(r.detail, detail);
      assert.equal(r.lastRun, null);
      assert.ok(Date.now() - Date.parse(r.checkedAt) < MIN, 'checkedAt, not the page\'s updated_at');
    }
    assert.equal(seen[0], '/api/v2/status.json');
    say('none');
    await read();
    const before = seen.length;
    await readStatus(src);
    assert.equal(seen.length, before, 'cached for a few minutes');
    for (const bad of [{ code: 503, body: '' }, { code: 301, body: '' }, { code: 200, body: '<html>' }, { code: 200, body: '{"status":{"indicator":"purple"}}' }, { code: 200, body: 'x'.repeat(300 * 1024) }]) {
      answer = bad;
      const kept = await read();
      assert.equal(kept.ok, true, `${bad.code} keeps the last good reading`);
      assert.match(kept.detail, /^the status page could not be read: .*; reading from .* ago: provider reports no outage$/);
      clearGhCache();
      const none = await read();
      assert.equal(none.ok, null, `${bad.code} with nothing kept`);
      assert.match(none.detail, /^the status page could not be read: /);
      say('none');
      await read();
    }
  });
  assert.equal((await readStatus({ type: 'statuspage', url: 'http://example.com' })).ok, null);
});

test('statuspage: maxAgeMin drops a kept reading that has grown too old', async () => {
  let code = 200;
  await withServer((req, res) => { res.writeHead(code); res.end('{"status":{"indicator":"none"}}'); }, async (base) => {
    const src = { type: 'statuspage', url: base, maxAgeMin: 30 };
    assert.equal((await readStatus(src, { ttlMs: 0 })).ok, true);
    code = 503;
    assert.equal((await readStatus(src, { ttlMs: 0, now: Date.now() + 10 * MIN })).ok, true);
    const old = await readStatus(src, { ttlMs: 0, now: Date.now() + 40 * MIN });
    assert.equal(old.ok, null);
    assert.equal(old.detail, 'the status page could not be read: it answered 503');
  });
});

test('http: an answer after more than 3 s is still up; one that never comes is failed, not unknown', async () => {
  await withServer((req, res) => { if (req.url === '/cold') setTimeout(() => res.end('ok'), 3300); }, async (base) => {
    assert.equal((await readStatus({ type: 'http', url: `${base}/cold` })).ok, true);
    const hung = await readStatus({ type: 'http', url: `${base}/never` }, { timeout: 500 });
    assert.equal(hung.ok, false);
    assert.match(hung.detail, /no answer within/);
  });
});

test('config: statuspage is a service type with a checked address; branch and event reach the gh reader', () => {
  const { config, errors } = normalizeHomeConfig({
    automations: [{ id: 'bake', name: 'Bake', what: 'bakes', status: { ...GH, branch: 'release', event: 'pull_request' } }],
    services: [
      { id: 'mail', name: 'Mail', what: 'sends', status: { type: 'statuspage', url: 'https://status.example.com' } },
      { id: 'bad', name: 'Bad', what: 'x', status: { type: 'statuspage', url: 'http://status.example.com' } },
    ],
  });
  assert.deepEqual([config.automations[0].status[0].branch, config.automations[0].status[0].event], ['release', 'pull_request']);
  assert.equal(config.services[0].status.length, 1);
  assert.equal(config.services[1].status.length, 0);
  assert.match(errors.join('\n'), /"url" should start with https/);
});

/** The guard: the ids of rows that read "unknown" (every time field and reason comes from the config). */
async function unknownRows(raw, baseDir) {
  const { config } = normalizeHomeConfig(raw);
  const out = [];
  for (const e of [...config.automations, ...config.services]) {
    if (healthState(await readEntryStatus(e, { baseDir })) === 'unknown') out.push(e.id);
  }
  return out;
}

test('guard: a config shaped like a real one has no unknown row; a field that is not a time is caught', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'oven.json'), JSON.stringify({ state: 'idle', lastCheck: new Date().toISOString() }));
  await withFakeBin({ gh: "echo '[]'", launchctl: "printf 'x = {\\n\\tstate = waiting\\n\\tlast exit code = 0\\n}\\n'" }, () => withServer((req, res) => res.end(req.url.endsWith('status.json') ? '{"status":{"indicator":"none"}}' : 'ok'), async (base) => {
    const row = (id, status) => ({ id, name: id, what: 'x', status });
    const config = {
      automations: [
        row('oven', { type: 'json-file', path: 'oven.json', field: 'lastCheck', maxAgeMin: 60 }),
        row('release', GH),
        row('mixer', { type: 'launchctl', label: 'com.example.mixer' }),
      ],
      services: [
        row('mail', { type: 'statuspage', url: base }),
        row('api', { type: 'http', url: `${base}/health` }),
        row('payments', { type: 'none', monitored: false, reason: 'no live status by design' }),
      ],
    };
    assert.deepEqual(await unknownRows(config, dir), []);
    config.automations[0].status.field = 'state';
    assert.deepEqual(await unknownRows(config, dir), ['oven']);
  }));
});

test('a source that says how its file is written is not a config problem (the suite check reads "writes")', () => {
  const errors = [];
  normAutomations([{ id: 'a', name: 'A', what: 'w', trigger: 't', status: [{ type: 'log-tail', path: 'x.log', writes: 'events' }] }], errors);
  assert.deepEqual(errors.filter(e => e.includes('writes')), []);
});

test('a kept reading expires after an hour, and its age is said on the row while it shows', async () => {
  const now = Date.now();
  await withFakeBin({ gh: `echo '${run('success', new Date(now - 30 * MIN).toISOString())}'` }, async (set) => {
    await readStatus(GH, { ttlMs: 0, now });
    set('gh', 'echo "HTTP 401" >&2; exit 1');
    const kept = await readStatus(GH, { ttlMs: 0, now: now + 59 * MIN });
    assert.equal(kept.ok, true);
    assert.match(reasonFor(joinStatus([kept], now), now), /could not be read just now; this reading is from 59 min ago/);
    const old = await readStatus(GH, { ttlMs: 0, now: now + 61 * MIN });
    assert.equal(old.ok, null);
    assert.match(old.detail, /gh did not answer/);
  });
});
