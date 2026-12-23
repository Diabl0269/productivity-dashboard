// AGE456: an open ticket labelled automation:<id> is linked from that automation wherever its status shows.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import route from '../../server/home/automations-route.js';
import { clearStatusCache } from '../../server/home/status-cache.js';
import { problemList } from '../../shared/home-status-words.js';
import { overviewModel } from '../../shared/home-overview.js';

const CH = fileURLToPath(new URL('../../ch', import.meta.url));
const dirs = [];
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const ticket = (id, labels, extra = {}) => ({ id, title: `Fix ${id}`, checked: false, labels, ...extra });
const doc = (sections) => ({ version: 1, sections: Object.entries(sections).map(([id, tasks]) => ({ id, name: id, tasks })) });

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-tickets-'));
  dirs.push(root);
  const config = path.join(root, 'home.config.json');
  fs.writeFileSync(path.join(root, 'tick.json'), JSON.stringify({ at: new Date().toISOString(), ok: false }));
  fs.writeFileSync(config, JSON.stringify({
    title: 'Bakery', groups: [],
    automations: [{ id: 'oven', name: 'Oven timer', what: 'Bakes', status: [{ type: 'json-file', path: 'tick.json', field: 'at', okField: 'ok' }] }],
  }));
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ home: { bakery: config } }));
  const write = sections => fs.writeFileSync(path.join(root, 'tasks.json'), JSON.stringify(doc(sections)));
  return { root, write };
}
const get = async (root) => (await route.handle({ url: new URL('http://x/api/home/automations'), deps: { dataRoot: root } })).body;

const SECTIONS = {
  todo: [ticket('T1', ['Automation:oven ']), ticket('T2', ['automation:other']), ticket('T3', ['automation:oven'], { checked: true })],
  backlog: [ticket('T4', ['automation:oven'])],
  review: [ticket('T5', ['automation:oven'])],
  done: [ticket('T6', ['automation:oven'])],
  archive: [ticket('T7', ['automation:oven'])],
};

test('the route links open labelled tickets, and drops one closed while the status is still cached', async () => {
  clearStatusCache();
  const { root, write } = fixture();
  write(SECTIONS);
  const [row] = (await get(root)).automations;
  assert.deepEqual(row.tickets, [{ id: 'T1', title: 'Fix T1' }, { id: 'T4', title: 'Fix T4' }]);
  write({ review: [ticket('T1', ['automation:oven']), ticket('T4', ['automation:oven'])] });
  assert.equal((await get(root)).automations[0].tickets, undefined);
});

test('an unreadable tasks file still returns the statuses', async () => {
  clearStatusCache();
  const { root } = fixture();
  fs.writeFileSync(path.join(root, 'tasks.json'), '{ nope');
  const [row] = (await get(root)).automations;
  assert.equal(row.result.ok, false);
  assert.equal(row.tickets, undefined);
});

test('ch tasks automations names the open ticket, in text and in --json', () => {
  const { root, write } = fixture();
  write(SECTIONS);
  const run = (...args) => spawnSync(process.execPath, [CH, 'tasks', 'automations', ...args], { env: { ...process.env, CH_HOME: root }, encoding: 'utf8' });
  const text = run();
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /ticket T1: Fix T1\n\s+ticket T4: Fix T4/);
  assert.doesNotMatch(text.stdout, /T5|T6|T7/);
  assert.deepEqual(JSON.parse(run('--json').stdout).automations[0].tickets.map(t => t.id), ['T1', 'T4']);
});

test('the Overview health line carries the tickets of the failed automation', () => {
  const tickets = [{ id: 'T1', title: 'Fix T1' }];
  const problems = problemList([{ id: 'oven', name: 'Oven timer', tickets, result: { ok: false, late: false, sources: [{}] } }]).map(p => ({ ...p, kind: 'automation' }));
  const model = overviewModel(doc({ todo: [] }), null, new Map(), null, Date.now(), { health: { problems } });
  assert.deepEqual(model.health.lines[0].tickets, tickets);
});
