/** GET /api/home/alerts (MAR137): only files the config names, plain words for every bad one. Temp folders only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import alertsRoute, { MAX_ALERT_BYTES } from '../../server/home/alerts-route.js';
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

test('a file named relative to the config is read and parsed', () => {
  const { body } = GET(setup());
  assert.equal(body.project, 'bakery');
  assert.equal(body.alerts[0].id, 'replies');
  assert.deepEqual(body.sources, [{ id: 'replies', file: FILE, error: null }]);
});

test('"~/" is the home folder', () => {
  const s = setup({ alerts: [{ id: 'replies', type: 'reply-file', path: '~/docs/replies.json' }] });
  const was = process.env.HOME;
  process.env.HOME = s.dir;
  try { assert.deepEqual(GET(s).body.sources[0].file, FILE); } finally { process.env.HOME = was; }
});

test('the request cannot name a path', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.dir, 'other.json'), '{"secret":true}');
  const { body } = GET(s, `?project=bakery&path=${encodeURIComponent(path.join(s.dir, 'other.json'))}&id=x&file=other.json`);
  assert.deepEqual(body.sources.map(x => x.id), ['replies']);
  assert.ok(!JSON.stringify(body).includes('secret'));
  assert.throws(() => GET(s, '?project=..%2Fetc'), e => e.status === 400);
  assert.deepEqual(GET(s, '?project=nobody').body.sources, []);
});

test('missing, too big, invalid JSON and a folder are plain words, not a failed request', () => {
  const error = opts => GET(setup(opts)).body.sources[0].error;
  assert.match(error({ file: null }), /is missing/);
  assert.match(error({ file: 'x'.repeat(MAX_ALERT_BYTES + 1) }), /larger than 1 MB/);
  assert.match(error({ file: '{nope' }), /not valid JSON/);
  const s = setup({ file: null });
  fs.mkdirSync(path.join(s.dir, 'docs', 'replies.json'));
  assert.match(GET(s).body.sources[0].error, /not a regular \.json file/);
});
