/**
 * cli/test/tasks-live-slice.test.js (PRO168): the dashboard loads a live slice of the tracker.
 *
 * Covers the pure slice (shared/tasks-slice.js), GET /tasks.json?scope=live and GET /api/tickets on the real
 * serve.js (throwaway CH_HOME), and the dashboard path against that server (http-loader, tasks-full,
 * tasks-ticket-io, tasks-io): archive tickets arrive as stubs, load in full on demand, and a save never
 * writes a stub or loses what a stub lacks. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeTasksDoc, readTasksDoc, readTasksText, readTasksLiveTextWithSignature, ticketPath, tasksEtag, tasksRev } from '../../shared/tasks-files.js';
import { liveSlice, stubOf, isStub } from '../../shared/tasks-slice.js';
import { shippedLine } from '../../shared/ticket-summary.js';
import { tokenHeaders } from './helpers/token.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '../..');
const js = path.join(REPO_ROOT, 'dashboard', 'js');
const DAY = 86400000;
const NOW = Date.now(); // the server slices against the real clock, so the fixture is relative to it
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();

const tk = (id, extra = {}) => ({
  id, title: `title ${id}`, checked: false, priority: 'medium', type: 'task', created: '2026-01-01', updated: '2026-01-02',
  subtasks: [], ...extra,
});
const archived = (id, closedDaysAgo, extra = {}) => tk(id, {
  checked: true, description: `long description of ${id}`, labels: ['lbl'], project: 'bakery',
  history: [{ at: iso(closedDaysAgo), event: 'moved', from: 'review', to: 'done' }],
  decisions: [{ at: '2026-01-03', text: `decided ${id}` }], ...extra,
});
const docOf = () => ({
  version: 1, ticketTypes: [], meta: { projects: [] },
  sections: [
    { id: 'todo', name: 'To do', tasks: [tk('A1', { description: 'plain' }), tk('A2')] },
    { id: 'done', name: 'Done', tasks: [tk('D1', { checked: true })] },
    { id: 'archive', name: 'Archive', tasks: [archived('Z1', 90), archived('Z2', 80), archived('Z3', 2), archived('Z4', 60, { result: { unverified: ['x'], shipped: ['y'] } })] },
  ],
});
function makeRoot(doc = docOf()) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-live-slice-'));
  fs.writeFileSync(path.join(root, 'config.json'), '{}');
  fs.mkdirSync(path.join(root, 'tasks.d', 'tickets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tasks.d', 'index.json'), '{}');
  writeTasksDoc(root, doc);
  return root;
}
const fileJson = (root, id) => JSON.parse(fs.readFileSync(ticketPath(root, id), 'utf8'));

// ---- the pure slice ----------------------------------------------------------------------

test('liveSlice: every ticket outside the hot rules becomes a summary with only the listed keys; recently closed ones carry what their readers need', () => {
  const doc = docOf();
  const before = JSON.stringify(doc);
  const out = liveSlice(doc, { now: NOW });
  assert.equal(JSON.stringify(doc), before, 'the input is not mutated');
  // PRO200: a cold ticket outside the archive is a summary too; its card text is the preview.
  const a1 = out.sections[0].tasks[0];
  assert.equal(a1.stub, true);
  assert.equal(a1.description, undefined);
  assert.equal(a1.summary.preview, 'plain');
  assert.equal(out.sections[1].tasks[0].stub, true, 'done with no closing time: a summary');
  const [z1, z2, z3, z4] = out.sections[2].tasks;
  const { summary: z1sum, ...z1rest } = z1;
  assert.deepEqual(z1rest, {
    id: 'Z1', title: 'title Z1', stub: true, type: 'task', project: 'bakery', labels: ['lbl'],
    updated: '2026-01-02', created: '2026-01-01', priority: 'medium', checked: true, subtasks: [],
  });
  assert.equal(z1sum.hasDecisions, true);
  assert.equal(z1sum.closedAt, NOW - 90 * DAY);
  assert.equal(z2.stub, true);
  assert.equal(z3.stub, true, 'closed 2 days ago: a summary (PRO200)');
  assert.equal(z3.description, undefined);
  assert.equal(z3.summary.preview, undefined, 'an archive stub carries no description text, as before PRO200');
  assert.equal(z1sum.preview, undefined);
  assert.equal(z3.summary.closedAt, NOW - 2 * DAY);
  assert.equal(z3.summary.doneAt, iso(2), 'closed lately: when it moved into done');
  assert.equal(z3.summary.finishedMoveAt, NOW - 2 * DAY);
  assert.equal(z1sum.doneAt, undefined, 'closed long ago: no recent-closure fields');
  assert.deepEqual(z4.result, { unverified: ['x'] }, 'only unverified is carried');
  assert.equal(z1.result, undefined, 'no result key when nothing unverified');
  assert.equal(isStub(z1), true);
  assert.equal(isStub(z3), true);
  const { summary: _q, ...q1 } = stubOf(tk('Q1', { lane: 'a', model: 'opus', reviewOf: 'Q0', parentId: 'E1', result: { unverified: [] } }));
  assert.deepEqual(q1, {
    id: 'Q1', title: 'title Q1', stub: true, type: 'task', parentId: 'E1', updated: '2026-01-02', created: '2026-01-01',
    priority: 'medium', checked: false, lane: 'a', model: 'opus', reviewOf: 'Q0', subtasks: [],
  });
  // Closed time falls back to result.at.
  const viaResult = liveSlice({ sections: [{ id: 'archive', tasks: [tk('R1', { result: { at: iso(1) } })] }] }, { now: NOW });
  assert.equal(viaResult.sections[0].tasks[0].stub, true);
  assert.equal(viaResult.sections[0].tasks[0].summary.closedAt, Date.parse(iso(1)));
});

test('readTasksLiveTextWithSignature: its own cache, split and single layouts', () => {
  const root = makeRoot();
  const a = readTasksLiveTextWithSignature(root, { now: NOW });
  assert.equal(readTasksLiveTextWithSignature(root, { now: NOW }), a, 'cached while nothing changed');
  assert.ok(!a.text.includes('\n  '), 'compact');
  assert.equal(JSON.parse(a.text).sections[2].tasks[0].stub, true);
  assert.ok(JSON.parse(readTasksText(root)).sections[2].tasks[0].description, 'the full text is not the live one');
  const single = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-live-single-'));
  fs.writeFileSync(path.join(single, 'tasks.json'), JSON.stringify(docOf(), null, 2));
  assert.equal(JSON.parse(readTasksLiveTextWithSignature(single, { now: NOW }).text).sections[2].tasks[1].stub, true);
});

// ---- the server --------------------------------------------------------------------------

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
function request(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const raw = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString() }); });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
async function withServer(root, fn) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'serve.js'), String(port)], { env: { ...process.env, CH_HOME: root }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) {
      try { await request(port, 'GET', '/api/memory-manifest'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    return await fn(port);
  } finally {
    child.kill();
  }
}
const GZ = { 'Accept-Encoding': 'gzip' };
const ID = { 'Accept-Encoding': 'identity' };
const gunzip = (r) => zlib.gunzipSync(r.raw).toString();
const zOf = (text, id) => JSON.parse(text).sections.find((s) => s.id === 'archive').tasks.find((t) => t.id === id);

test('serve.js: /tasks.json?scope=live serves stubs under its own tags; full is unchanged; bodies never cross', async () => {
  const root = makeRoot();
  await withServer(root, async (port) => {
    const full = await request(port, 'GET', '/tasks.json', { headers: ID });
    assert.equal(full.text, readTasksText(root), 'full path unchanged');
    assert.equal(full.headers.etag, tasksEtag(root));

    const live = await request(port, 'GET', '/tasks.json?scope=live', { headers: ID });
    assert.match(live.headers.etag, /^"[0-9a-f]+-live"$/);
    assert.equal(live.headers.etag, full.headers.etag.slice(0, -1) + '-live"', 'same hash, its own suffix');
    assert.equal(live.headers['x-tasks-rev'], String(tasksRev(root).rev));
    assert.equal(live.headers.vary, 'Accept-Encoding');
    assert.equal(zOf(live.text, 'Z1').stub, true);
    assert.equal(zOf(live.text, 'Z1').description, undefined);
    assert.equal(JSON.parse(live.text).sections[0].tasks[0].summary.preview, 'plain', 'PRO200: cold todo tickets are summaries');

    // 304 per representation, never across.
    assert.equal((await request(port, 'GET', '/tasks.json?scope=live', { headers: { ...ID, 'If-None-Match': live.headers.etag } })).status, 304);
    assert.equal((await request(port, 'GET', '/tasks.json', { headers: { ...ID, 'If-None-Match': live.headers.etag } })).status, 200);
    assert.equal((await request(port, 'GET', '/tasks.json?scope=live', { headers: { ...ID, 'If-None-Match': full.headers.etag } })).status, 200);

    // gzip: full, live, full again, each decoding to its own document.
    const fullGz1 = await request(port, 'GET', '/tasks.json', { headers: GZ });
    const liveGz = await request(port, 'GET', '/tasks.json?scope=live', { headers: GZ });
    const fullGz2 = await request(port, 'GET', '/tasks.json', { headers: GZ });
    assert.match(liveGz.headers.etag, /^"[0-9a-f]+-live-gz"$/);
    assert.match(fullGz1.headers.etag, /^"[0-9a-f]+-gz"$/);
    assert.deepEqual(JSON.parse(gunzip(liveGz)), JSON.parse(live.text), 'live gzip decodes to the plain live body');
    assert.equal(zOf(gunzip(liveGz), 'Z1').stub, true);
    assert.equal(zOf(gunzip(fullGz1), 'Z1').description, 'long description of Z1');
    assert.equal(gunzip(fullGz2), gunzip(fullGz1));
    assert.equal((await request(port, 'GET', '/tasks.json?scope=live', { headers: { ...GZ, 'If-None-Match': liveGz.headers.etag } })).status, 304);
  });
});

test('serve.js: GET /api/tickets by ids and by section, bad id is 400', async () => {
  const root = makeRoot();
  await withServer(root, async (port) => {
    const byIds = await request(port, 'GET', '/api/tickets?ids=Z1,A1,NOPE9', { headers: GZ });
    assert.equal(byIds.status, 200);
    assert.equal(byIds.headers['content-encoding'], 'gzip');
    const out = JSON.parse(gunzip(byIds));
    assert.deepEqual(out.tickets.map((t) => t.id).sort(), ['A1', 'Z1']);
    assert.equal(out.tickets.find((t) => t.id === 'Z1').description, 'long description of Z1');
    assert.equal(out.tickets.find((t) => t.id === 'Z1').history.length, 1);
    assert.deepEqual(out.missing, ['NOPE9']);

    assert.equal((await request(port, 'GET', '/api/tickets?section=archive', { headers: ID })).status, 400, 'PRO202: only ?ids= is left');
    assert.equal((await request(port, 'GET', '/api/tickets?all=1', { headers: ID })).status, 400);

    assert.equal((await request(port, 'GET', '/api/tickets?ids=Z1,../x', { headers: ID })).status, 400);
    assert.equal((await request(port, 'GET', '/api/tickets', { headers: ID })).status, 400);
    assert.equal((await request(port, 'GET', `/api/tickets?ids=${Array.from({ length: 501 }, (_, i) => `T${i}`).join(',')}`, { headers: ID })).status, 400);
    assert.equal((await request(port, 'POST', '/api/tickets', { headers: { 'Content-Type': 'application/json', ...tokenHeaders(root) }, body: '{}' })).status === 405, false, 'POST is still the save route');
  });
});

// ---- the dashboard path, against the real server ------------------------------------------

const loader = await import(path.join(js, 'http-loader.js'));
const ticketIo = await import(path.join(js, 'tasks-ticket-io.js'));
const full = await import(path.join(js, 'tasks-full.js'));
const el = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'classList' ? { add() {}, remove() {}, toggle() {} } : k === 'style' ? {} : () => el(),
  set: () => true,
  apply: () => el(),
});

/** Run `fn` with fetch wired to the server; every request is logged as { method, url }. */
async function withTab(root, fn, { hook } = {}) {
  return withServer(root, async (port) => {
    const real = globalThis.fetch;
    const log = [];
    globalThis.fetch = async (u, init) => {
      const p = String(u).replace(/^\.\.\//, '/');
      const method = init?.method || 'GET';
      log.push({ method, url: p, body: init?.body });
      if (hook) { const r = await hook(p, method, init); if (r) return r; }
      // The served page's injected script adds the token to the dashboard's writes; do the same here.
      const sent = method === 'GET' ? init : { ...init, headers: { ...init.headers, ...tokenHeaders(root) } };
      return real(`http://127.0.0.1:${port}${p.startsWith('/') ? p : '/' + p}`, sent);
    };
    try {
      ticketIo.resetTicketSave();
      full.resetFull();
      const loaded = await loader.loadTasksViaHttp();
      const state = { sections: loaded.parsed.sections, tasks: loaded.parsed.tasks, ticketTypes: loaded.parsed.ticketTypes, meta: loaded.parsed.meta, hasChanges: false };
      let renders = 0;
      full.setFullCallbacks({ stateFn: () => state });
      return await fn({ state, log, port, renders: () => renders });
    } finally {
      globalThis.fetch = real;
    }
  });
}
const find = (st, id) => Object.values(st.tasks).flat().find((t) => t.taskId === id);

test('retag keeps the representation suffix of the tag we hold', () => {
  assert.equal(loader.retag('"aaa-live-gz"', '"bbb"'), '"bbb-live-gz"');
  assert.equal(loader.retag('"aaa-live"', '"bbb-gz"'), '"bbb-live"');
  assert.equal(loader.retag('"aaa-gz"', '"bbb"'), '"bbb-gz"');
  assert.equal(loader.retag('"aaa"', '"bbb-gz"'), '"bbb"');
  assert.equal(loader.retag(null, '"bbb"'), '"bbb"');
});

test('a tab loads the live slice; a per-ticket save is clean and the next poll is quiet', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state, log }) => {
    assert.ok(log[0].url.includes('/tasks.json?scope=live'));
    assert.match(loader.getLastTaskEtag(), /-live(-gz)?"$/);
    assert.equal(find(state, 'Z1').stub, true);
    assert.equal(find(state, 'Z3').stub, true, 'recently closed: a summary too');

    find(state, 'A1').title = 'edited A1';
    const r = await ticketIo.saveChangedTickets(state);
    assert.equal(r.done, true);
    assert.equal(fileJson(root, 'A1').title, 'edited A1');
    assert.equal(fileJson(root, 'Z1').description, 'long description of Z1');
    const post = JSON.parse(log.find((l) => l.method === 'POST').body);
    assert.match(post.baseEtag, /-live(-gz)?"$/);
    assert.equal(loader.getLastTaskEtag().replace(/-live(-gz)?"$/, ''), tasksEtag(root).replace(/"$/, ''), 'clean: the tag moved to the store tag, same representation');
    assert.equal(loader.getLastTaskRev(), tasksRev(root).rev);

    log.length = 0;
    const updates = [];
    loader.startHttpTaskWatching((p) => updates.push(p), { intervalMs: 40, onChanges: (f) => updates.push(f) });
    await new Promise((r) => setTimeout(r, 250));
    loader.stopHttpTaskWatching();
    assert.equal(updates.length, 0);
    assert.ok(log.length > 0 && log.every((l) => l.url.startsWith('/api/tasks/changes')), `no whole fetch: ${[...new Set(log.map((l) => l.url))]}`);
  });
});

test('ensureFull loads an archived ticket in place; editing it keeps description and history', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state, log, renders }) => {
    const row = find(state, 'Z1');
    assert.equal(row.stub, true);
    assert.equal(await full.ensureFull(['Z1', 'A1']), true);
    assert.equal(find(state, 'Z1'), row, 'same object');
    assert.equal(row.stub, false);
    assert.equal(row.description, 'long description of Z1');
    assert.equal(renders(), 0, 'no global redraw for single tickets (PRO177)');
    assert.equal(log.filter((l) => l.url.startsWith('/api/tickets?ids=')).length, 1);
    assert.equal(JSON.parse(loader.getLastTaskContent()).sections[2].tasks[0].description, 'long description of Z1', 'the base holds it in full');

    row.title = 'renamed Z1';
    assert.equal((await ticketIo.saveChangedTickets(state)).done, true);
    const z1 = fileJson(root, 'Z1');
    assert.equal(z1.title, 'renamed Z1');
    assert.equal(z1.description, 'long description of Z1');
    assert.equal(z1.history.length, 1);
    assert.equal(z1.stub, undefined);
  });
});

test('ensureFull dedupes concurrent requests; an old server (404) and a network error are a quiet no-op', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state, log }) => {
    const [a, b] = await Promise.all([full.ensureFull(['Z2']), full.ensureFull(['Z2'])]);
    assert.equal(a && b, true);
    assert.equal(log.filter((l) => l.url.startsWith('/api/tickets?ids=')).length, 1, 'one request for two callers');
    assert.equal(find(state, 'Z2').stub, false);
  });
  await withTab(root, async ({ state }) => {
    assert.equal(await full.ensureFull(['Z1']), false);
    assert.equal(await full.ensureFull(['Z1', 'Z2']), false);
    assert.equal(find(state, 'Z1').stub, true);
  }, { hook: (p) => (p.startsWith('/api/tickets') ? new Response('Not found', { status: 404 }) : null) });
  await withTab(root, async ({ state }) => {
    assert.equal(await full.ensureFull(['Z1']), false);
    assert.equal(find(state, 'Z1').stub, true);
  }, { hook: (p) => { if (p.startsWith('/api/tickets')) throw new Error('offline'); return null; } });
});

test('asking for every stub fills them all; an edited stub is left to the server merge', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state, log }) => {
    find(state, 'Z2').title = 'edited stub, never filled';
    state.hasChanges = true; // what markChanged does
    const stubIds = Object.values(state.tasks).flat().filter((t) => full.isStub(t)).map((t) => t.taskId);
    assert.equal(await full.ensureFull(stubIds), true);
    assert.equal(log.filter((l) => l.url.startsWith('/api/tickets?all=1')).length, 0, 'PRO202: no whole-tracker request');
    assert.equal(find(state, 'A1').description, 'plain', 'PRO200: every section is filled, not only the archive');
    assert.equal(find(state, 'Z1').description, 'long description of Z1');
    assert.equal(find(state, 'Z2').stub, true, 'the edited stub was not replaced');
    assert.equal(find(state, 'Z2').title, 'edited stub, never filled');
    assert.equal(Object.values(state.tasks).flat().some((x) => full.isStub(x)), true);

    assert.equal((await ticketIo.saveChangedTickets(state)).done, true);
    const z2 = fileJson(root, 'Z2');
    assert.equal(z2.title, 'edited stub, never filled');
    assert.equal(z2.description, 'long description of Z2', 'PRO166 merge: what the stub lacks stays');
    assert.equal(z2.history.length, 1);
    assert.equal(z2.stub, undefined);
  });
});

test('a stub edited and saved without ever being filled keeps its description and history on disk', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state }) => {
    find(state, 'Z4').title = 'new title only';
    assert.equal((await ticketIo.saveChangedTickets(state)).done, true);
    const z4 = fileJson(root, 'Z4');
    assert.equal(z4.title, 'new title only');
    assert.equal(z4.description, 'long description of Z4');
    assert.deepEqual(z4.history.length, 1);
    assert.deepEqual(z4.result, { unverified: ['x'], shipped: ['y'] });
  });
});

test('fillBase during an in-flight save does not revert to a stub', async () => {
  const root = makeRoot();
  let release;
  const gate = new Promise((r) => { release = r; });
  let postSeen;
  const seen = new Promise((r) => { postSeen = r; });
  await withTab(root, async ({ state }) => {
    find(state, 'A1').title = 'saving';
    const saving = ticketIo.saveChangedTickets(state);
    await seen; // the POST is on the wire, the save has not finished
    assert.equal(await full.ensureFull(['Z1']), true);
    release();
    assert.equal((await saving).done, true);
    const base = JSON.parse(loader.getLastTaskContent());
    const z1 = base.sections[2].tasks.find((t) => t.id === 'Z1');
    assert.equal(z1.stub, undefined, 'the base was not written back as a stub');
    assert.equal(z1.description, 'long description of Z1');
    assert.equal(find(state, 'Z1').description, 'long description of Z1');
    // And the next edit of that ticket saves against the filled base.
    find(state, 'Z1').title = 'after';
    assert.equal((await ticketIo.saveChangedTickets(state)).done, true);
    assert.equal(fileJson(root, 'Z1').description, 'long description of Z1');
  }, {
    hook: async (p, method) => {
      if (method === 'POST' && p === '/api/tickets') { postSeen(); await gate; }
      return null;
    },
  });
});

test('tasks-io over HTTP never posts /api/save; an edited archive stub saves through /api/tickets and merges with the full stored ticket', async () => {
  globalThis.document = { getElementById: () => el(), createElement: () => el(), body: el() };
  globalThis.window = globalThis;
  const io = await import(path.join(js, 'tasks-io.js'));
  const root = makeRoot();
  await withTab(root, async ({ state, log }) => {
    io.setIOCallbacks({ stateFn: () => state, renderFn: () => () => {}, parseFn: () => () => {} });
    const z1 = find(state, 'Z1');
    assert.equal(z1.stub, true);
    z1.title = 'edited stub';
    state.hasChanges = true;
    await io.flushAutoSave();
    assert.equal(log.filter((l) => l.url === '/api/save').length, 0, 'no whole-tracker save');
    assert.equal(log.filter((l) => l.method === 'POST' && l.url === '/api/tickets').length, 1, 'one per-ticket save');
    const stored = fileJson(root, 'Z1');
    assert.equal(stored.title, 'edited stub');
    assert.equal(stored.description, 'long description of Z1', 'the full stored ticket is kept');
    assert.equal(stored.decisions.length, 1);
    assert.equal(stored.stub, undefined);
    assert.equal(state.hasChanges, false);
  });
});

test('the slice gives the recent-closure fields exactly to what Home "Finished lately" reads (its FINISHED_DAYS window)', async () => {
  const { FINISHED_DAYS, closedAtMs } = await import('../../shared/home-overview.js');
  const inside = archived('W1', FINISHED_DAYS - 0.01, { result: { shipped: ['built it', 'second'] } });
  const outside = archived('W2', FINISHED_DAYS + 0.01, { result: { shipped: ['built it'] } });
  const doc = { version: 1, sections: [{ id: 'archive', name: 'Archive', tasks: [inside, outside] }] };
  const [a, b] = liveSlice(doc, { now: NOW }).sections[0].tasks;
  assert.equal(isStub(a), true);
  assert.equal(isStub(b), true);
  assert.equal(shippedLine(a), 'built it', 'closed inside the window: the first shipped line travels');
  assert.equal(shippedLine(b), '', 'closed before the window: nothing extra');
  assert.equal(a.summary.closedAt, closedAtMs(inside));
  assert.equal(closedAtMs(inside), Date.parse(inside.history[0].at), 'home-overview re-exports the same closedAtMs');
});

// ---- ticking / noting a needs-tal line whose source ticket is an archive stub (review-state-loss) ----

/** Just enough DOM to draw the needs-tal rows and fire their listeners. */
class FakeEl {
  constructor(tag) {
    Object.assign(this, { tag, children: [], listeners: {}, dataset: {}, style: {}, value: '', className: '', isConnected: true });
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  appendChild(n) { this.children.push(n); return n; }
  append(...n) { this.children.push(...n); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  setAttribute() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  contains() { return false; }
  focus() {}
  all() { return [this, ...this.children.flatMap((c) => (c.all ? c.all() : []))]; }
}
const LINE = 'needs-tal: taste: does it feel right';
const needsTalDoc = () => {
  const doc = docOf();
  doc.sections[0].tasks.push(tk('E1', { type: 'epic', result: { unverified: [`Z5: ${LINE}`] } }));
  doc.sections[2].tasks.push(archived('Z5', 60, { parentId: 'E1', result: { at: iso(60), shipped: ['built'], unverified: [LINE] } }));
  return doc;
};
const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };

async function withNeedsTalRow(run, opts) {
  globalThis.document = { getElementById: () => el(), createElement: (t) => new FakeEl(t), createTextNode: (t) => ({ t }), addEventListener() {}, querySelectorAll: () => [], body: el() };
  globalThis.window = globalThis;
  globalThis.requestAnimationFrame ||= () => 0;
  const io = await import(path.join(js, 'tasks-io.js'));
  const { renderNeedsTalLines } = await import(path.join(js, 'run-plan-review.js'));
  const root = makeRoot(needsTalDoc());
  await withTab(root, async ({ state, log }) => {
    io.setIOCallbacks({ stateFn: () => state, renderFn: () => () => {}, parseFn: () => () => {} });
    let redraws = 0;
    const ctx = { findTicket: (id) => find(state, id) || null, redraw: () => { redraws++; }, doc: { sections: [] }, getState: () => state };
    const box = renderNeedsTalLines(ctx, [{ from: 'Z5', text: 'taste: does it feel right' }], 'E1');
    assert.equal(find(state, 'Z5').stub, true);
    await run({ state, log, root, io, box, redraws: () => redraws });
    state.hasChanges = false; // no save timer may outlive the server
  }, opts);
}

test('ticking a needs-tal line of an archived ticket loads it in full and the tick is stored', async () => {
  await withNeedsTalRow(async ({ state, root, io, box, redraws }) => {
    box.all().find((n) => n.type === 'checkbox').listeners.change();
    await until(() => redraws() > 0);
    await io.flushAutoSave();
    assert.equal(find(state, 'Z5').stub, false);
    const z5 = fileJson(root, 'Z5');
    assert.equal(z5.result.unverified, undefined, 'the tick is stored');
    assert.deepEqual(z5.result.shipped, ['built']);
    assert.equal(z5.description, 'long description of Z5');
    assert.equal(fileJson(root, 'E1').result.unverified, undefined);
  });
});

test('a tick that cannot load the archived ticket edits nothing', async () => {
  await withNeedsTalRow(async ({ state, root, box, redraws }) => {
    box.all().find((n) => n.type === 'checkbox').listeners.change();
    await until(() => redraws() > 0);
    assert.equal(state.hasChanges, false);
    assert.deepEqual(find(state, 'Z5').result.unverified, [LINE]);
    assert.deepEqual(find(state, 'E1').result.unverified, [`Z5: ${LINE}`]);
    assert.deepEqual(fileJson(root, 'Z5').result.unverified, [LINE]);
  }, { hook: (p) => (p.startsWith('/api/tickets?') ? new Response('Not found', { status: 404 }) : null) });
});

test('a note on a needs-tal line of an archived ticket goes on the full ticket', async () => {
  await withNeedsTalRow(async ({ state, root, io, box }) => {
    const input = box.all().find((n) => n.className === 'td-review-note-input');
    box.all().find((n) => n.className === 'td-review-note-kind').value = 'fix'; // a real select starts on its first option
    input.value = 'too slow';
    input.listeners.keydown({ key: 'Enter', preventDefault() {} });
    await until(() => find(state, 'Z5').reviewNotes?.length);
    await io.flushAutoSave();
    assert.equal(find(state, 'Z5').stub, false);
    assert.equal(fileJson(root, 'Z5').reviewNotes[0].text, 'too slow');
    assert.equal(fileJson(root, 'Z5').description, 'long description of Z5');
  });
});

test('two in-place edits of `result` in a row both reach the server (the base does not share objects with the rows)', async () => {
  const doc = docOf();
  doc.sections[0].tasks[0].result = { unverified: ['one', 'two', 'three'] };
  const root = makeRoot(doc);
  await withTab(root, async ({ state }) => {
    const drop = async (line) => {
      const row = find(state, 'A1');
      row.result.unverified = row.result.unverified.filter((x) => x !== line);
      assert.equal((await ticketIo.saveChangedTickets(state)).done, true);
    };
    await drop('one');
    await drop('two');
    assert.deepEqual(fileJson(root, 'A1').result.unverified, ['three']);
  });
});

test('PRO200: opening a ticket does not build the save base; the base built later holds the filled ticket', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state }) => {
    assert.equal(ticketIo.isBaseBuilt(), false, 'a load alone builds no base');
    assert.equal(await full.ensureFull(['Z1']), true);
    assert.equal(find(state, 'Z1').stub, false, 'the row was still filled');
    assert.equal(find(state, 'Z1').description, 'long description of Z1');
    assert.equal(ticketIo.isBaseBuilt(), false, 'a fill before the base exists does not build it');

    find(state, 'Z1').title = 'renamed Z1'; // the first save builds the base and applies the waiting fill
    state.hasChanges = true;
    assert.equal((await ticketIo.saveChangedTickets(state)).done, true);
    assert.equal(ticketIo.isBaseBuilt(), true);
    const z1 = JSON.parse(loader.getLastTaskContent()).sections[2].tasks.find((t) => t.id === 'Z1');
    assert.equal(z1.stub, undefined);
    assert.equal(z1.description, 'long description of Z1');
    assert.equal(fileJson(root, 'Z1').description, 'long description of Z1');
  });
});

test('PRO200: an edited stub is not overwritten by a fill, with or without a base', async () => {
  const root = makeRoot();
  await withTab(root, async ({ state }) => {
    find(state, 'Z2').title = 'mine';
    state.hasChanges = true; // what markChanged does
    assert.equal(await full.ensureFull(['Z2']), true);
    assert.equal(find(state, 'Z2').stub, true);
    assert.equal(find(state, 'Z2').title, 'mine');
  });
});
