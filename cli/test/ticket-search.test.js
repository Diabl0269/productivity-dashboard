/**
 * cli/test/ticket-search.test.js (PRO201): the one ticket matcher (shared/ticket-search.js) and GET /api/tickets/search.
 * Synthetic tickets only; the endpoint runs on a real serve.js with a throwaway CH_HOME.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { tokenHeaders } from './helpers/token.js';
import { searchTickets, haystackText } from '../../shared/ticket-search.js';
import { ticketRows, filterRows } from '../../shared/home-ticket-rows.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const tk = (id, extra = {}) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], created: '2026-01-01', updated: '2026-01-02', ...extra });
function fixtureDoc() {
  return {
    version: 1, ticketTypes: [], meta: {},
    sections: [
      { id: 'todo', name: 'To do', tasks: [tk('E1', { type: 'epic', title: 'Orchard epic', project: 'app' }), tk('A1', { parentId: 'E1', project: 'app', labels: ['model:sonnet'] })] },
      { id: 'archive', name: 'Archive', tasks: [
        tk('Z1', { title: 'Old plum', parentId: 'E1', project: 'app', description: 'Notes about the plum harvest.', checked: true, updated: '2026-02-01' }),
        tk('Z2', { title: 'Old pear', project: 'web', description: 'Pear jam', notes: ['remember the quince jelly'], result: ['Shipped: apricot tart'], labels: ['fruit'], assignee: 'sam', updated: '2026-03-01' }),
        tk('Z3', { title: 'Old fig', project: 'app', lane: 'orchard-lane', description: 'Fig tree', updated: '2026-01-15' }),
      ] },
    ],
  };
}
const ids = (r) => r.results.map(x => x.id);

test('matcher: every Home haystack field is found, and the old Home matcher agrees on the archive', () => {
  const doc = fixtureDoc();
  const rows = ticketRows(doc, null, {}, {});
  for (const q of ['plum', 'orchard', 'fruit', 'sam', 'sonnet', 'app', 'orchard-lane', 'done', 'old', 'z2', 'label:fruit', 'project:web', 'epic:E1', 'has:parent', 'is:done', 'nothing-here', 'old project:app']) {
    const home = filterRows(rows, { text: q, showDone: true }).filter(r => r.section === 'archive').map(r => r.id).sort();
    const server = ids(searchTickets(doc, { q, section: 'archive', limit: 500 })).sort();
    assert.deepEqual(server, home, `query "${q}"`);
  }
  // the shared field list is exactly what Home read before
  for (const r of rows) {
    const old = [r.id, r.title, r.description, r.epicId, r.epicTitle, r.placeName, r.lane, r.project, r.assignee, r.model, r.state, ...r.labels].join(' ').toLowerCase();
    assert.equal(haystackText(r), old, r.id);
  }
});

test('matcher: notes and result lines are searched on the server, with a snippet', () => {
  const doc = fixtureDoc();
  const r = searchTickets(doc, { q: 'quince', section: 'archive' });
  assert.deepEqual(ids(r), ['Z2']);
  assert.match(r.results[0].snippet, /quince jelly/);
  assert.deepEqual(ids(searchTickets(doc, { q: 'apricot' })), ['Z2']);
  assert.match(searchTickets(doc, { q: 'harvest', section: 'archive' }).results[0].snippet, /plum harvest/);
});

test('matcher: newest first, section and project filters, paging', () => {
  const doc = fixtureDoc();
  assert.deepEqual(ids(searchTickets(doc, { section: 'archive' })), ['Z2', 'Z1', 'Z3']);
  assert.deepEqual(ids(searchTickets(doc, { section: 'archive', project: 'app' })), ['Z1', 'Z3']);
  const p1 = searchTickets(doc, { section: 'archive', limit: 2 });
  assert.deepEqual([ids(p1), p1.total, p1.nextOffset], [['Z2', 'Z1'], 3, 2]);
  const p2 = searchTickets(doc, { section: 'archive', limit: 2, offset: 2 });
  assert.deepEqual([ids(p2), p2.nextOffset], [['Z3'], null]);
});

const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const get = (port, urlPath, headers) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: urlPath, headers }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
  }).on('error', reject);
});

test('GET /api/tickets/search: paging, project filter, and a ~1 MB archive inside a time budget', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-search-'));
  fs.mkdirSync(path.join(dir, 'tasks.d', 'tickets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), '{}');
  const archive = [];
  for (let i = 1; i <= 1200; i++) {
    archive.push(tk(`Q${i}`, {
      title: `Archived item ${i}`, checked: true, project: i % 2 ? 'app' : 'web', updated: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      description: `Filler text ${'lorem ipsum dolor sit amet '.repeat(30)} ${i === 777 ? 'needle-in-haystack' : ''}`,
    }));
  }
  const doc = { version: 1, ticketTypes: [], meta: {}, sections: [{ id: 'todo', name: 'To do', tasks: [tk('LIVE1')] }, { id: 'archive', name: 'Archive', tasks: archive }] };
  fs.writeFileSync(path.join(dir, 'tasks.d', 'index.json'), JSON.stringify({ ...doc, sections: doc.sections.map(s => ({ ...s, tasks: s.tasks.map(t => t.id) })) }));
  let bytes = 0;
  for (const t of [...doc.sections[0].tasks, ...archive]) { const text = JSON.stringify(t); bytes += text.length; fs.writeFileSync(path.join(dir, 'tasks.d', 'tickets', `${t.id}.json`), text); }
  assert.ok(bytes > 1_000_000, `fixture is ~1 MB (${bytes})`);
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'serve.js'), String(port)], { env: { ...process.env, CH_HOME: dir }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await get(port, '/api/memory-manifest'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    const auth = tokenHeaders(dir);
    const call = async (qs) => { const r = await get(port, `/api/tickets/search?${qs}`, auth); assert.equal(r.status, 200, r.body); return JSON.parse(r.body); };

    let t0 = Date.now();
    let r = await call('q=needle-in-haystack&section=archive');
    const cold = Date.now() - t0;
    assert.deepEqual(ids(r), ['Q777']);
    assert.match(r.results[0].snippet, /needle-in-haystack/);
    t0 = Date.now();
    r = await call('q=needle-in-haystack&section=archive');
    const warm = Date.now() - t0;
    assert.ok(cold < 5000 && warm < 1000, `time budget: cold ${cold} ms, warm ${warm} ms`);

    r = await call('section=archive&limit=500');
    assert.equal(r.total, 1200);
    assert.equal(r.results.length, 500);
    assert.equal(r.nextOffset, 500);
    const seen = new Set(ids(r));
    for (let off = r.nextOffset; off != null;) { const n = await call(`section=archive&limit=500&offset=${off}`); n.results.forEach(x => seen.add(x.id)); off = n.nextOffset; }
    assert.equal(seen.size, 1200, 'paging visits every ticket once');
    assert.equal((await call('section=archive&limit=5&cursor=5')).offset, 5);

    r = await call('q=lorem&section=archive&project=web&limit=500');
    assert.equal(r.total, 600);
    assert.ok(r.results.every(x => x.project === 'web'));
    assert.deepEqual(ids(await call('q=live1')), ['LIVE1']);
    assert.equal((await call('q=nothing-matches-this&section=archive')).total, 0);
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
