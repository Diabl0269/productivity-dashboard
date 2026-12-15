/**
 * cli/test/tickets-save.test.js (PRO166): the dashboard saves only the tickets it changed.
 *
 * Every test drives the real client path (loadTasksJson -> state -> saveChangedTickets) against the real
 * route (server/tickets-route.js) on a throwaway tasks.d/, with fetch wired straight to the handler.
 * The first test is the guard the sliced load (PRO168) depends on: a page holding archive tickets as
 * stubs leaves every unchanged ticket file byte-identical and never writes a stub.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  writeTasksDoc, readTasksDoc, readTasksText, ticketPath, indexPath, tasksEtag, splitDoc,
} from '../../shared/tasks-files.js';
import { hasStubTicket, applyTicketSave } from '../../shared/tasks-ticket-save.js';
import { tokenHeaders } from './helpers/token.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '../..');
const js = path.join(REPO_ROOT, 'dashboard', 'js');
const { loadTasksJson, serializeTicketRow } = await import(path.join(js, 'tasks-json.js'));
const httpLoader = await import(path.join(js, 'http-loader.js'));
const ticketIo = await import(path.join(js, 'tasks-ticket-io.js'));
const { handleTicketsSave } = await import(path.join(REPO_ROOT, 'server', 'tickets-route.js'));

const full = (id, extra = {}) => ({
  id, title: `title ${id}`, checked: false, priority: 'medium', type: 'task', created: '2026-01-01', updated: '2026-01-02',
  subtasks: [], ...extra,
});
const archived = (id) => full(id, {
  checked: true, description: `long description of ${id}`,
  history: [{ at: '2026-01-03T00:00:00.000Z', event: 'moved', from: 'todo', to: 'archive' }],
  decisions: [{ at: '2026-01-03', text: `decided ${id}` }],
});
const stubOf = (t) => ({ id: t.id, title: t.title, type: t.type, updated: t.updated, stub: true });
const docText = (doc) => JSON.stringify(doc, null, 2) + '\n';

function makeRoot(doc, layout = 'split') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-ticket-save-'));
  if (layout === 'split') {
    fs.mkdirSync(path.join(root, 'tasks.d', 'tickets'), { recursive: true });
    fs.writeFileSync(path.join(root, 'tasks.d', 'index.json'), '{}');
  }
  writeTasksDoc(root, doc);
  return root;
}

/** fetch wired to the real route handler, recording each request. */
function wireFetch(root, log = []) {
  globalThis.fetch = async (url, init) => {
    log.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    if (url !== '/api/tickets') throw new Error(`unexpected fetch ${url}`);
    let status = 0; let out = '';
    const res = { writeHead: (s) => { status = s; }, end: (b) => { out = b; } };
    await handleTicketsSave({}, res, { dataRoot: root, corsHeaders: {}, readBody: async () => init.body });
    return { status, ok: status >= 200 && status < 300, json: async () => JSON.parse(out) };
  };
  return log;
}

/** A dashboard tab that loaded `text` (served with `etag`). */
function loadTab(text, etag = null) {
  ticketIo.resetTicketSave();
  httpLoader.setLastTaskContent(text);
  httpLoader.setLastTaskEtag(etag);
  const r = loadTasksJson(text);
  return { sections: r.sections, tasks: r.tasks, ticketTypes: r.ticketTypes, meta: r.meta, hasChanges: false };
}
const find = (st, id) => Object.values(st.tasks).flat().find(t => t.taskId === id);
const fileText = (root, id) => fs.readFileSync(ticketPath(root, id), 'utf8');
const fileJson = (root, id) => JSON.parse(fileText(root, id));

function baseDoc() {
  return {
    version: 1, ticketTypes: [], meta: { projects: [] },
    sections: [
      { id: 'todo', name: 'To do', tasks: ['A1', 'A2', 'A3', 'A4', 'A5'].map(id => full(id)) },
      { id: 'done', name: 'Done', tasks: [full('D1', { checked: true })] },
      { id: 'archive', name: 'Archive', tasks: [archived('Z1'), archived('Z2'), archived('Z3')] },
    ],
  };
}

beforeEach(() => { ticketIo.resetTicketSave(); });

test('guard: a tab holding archive stubs leaves unchanged files byte-identical and never writes a stub', async () => {
  const root = makeRoot(baseDoc());
  // The sliced load (PRO168): archive tickets arrive as one-line stubs.
  const sliced = baseDoc();
  sliced.sections[2].tasks = sliced.sections[2].tasks.map(stubOf);
  const st = loadTab(docText(sliced), tasksEtag(root));
  const ids = ['A1', 'A2', 'A3', 'A4', 'A5', 'D1', 'Z1', 'Z2', 'Z3'];
  const before = Object.fromEntries(ids.map(id => [id, fileText(root, id)]));
  const indexBefore = fs.readFileSync(indexPath(root), 'utf8');
  const log = wireFetch(root);

  find(st, 'A2').title = 'edited A2';
  const r = await ticketIo.saveChangedTickets(st);
  assert.equal(r.done, true);
  assert.deepEqual(log[0].body.changes.map(c => c.id), ['A2'], 'only the edited ticket is sent');
  assert.ok(JSON.stringify(log[0].body).length < 2000, 'the save is a few hundred bytes');
  for (const id of ids.filter(x => x !== 'A2')) assert.equal(fileText(root, id), before[id], `${id} untouched`);
  assert.equal(fs.readFileSync(indexPath(root), 'utf8'), indexBefore, 'index untouched');
  assert.equal(fileJson(root, 'A2').title, 'edited A2');

  // Editing a stub merges with the full ticket on disk: the title changes, everything the stub lacks stays.
  find(st, 'Z2').title = 'renamed archived';
  const r2 = await ticketIo.saveChangedTickets(st);
  assert.equal(r2.done, true);
  const z2 = fileJson(root, 'Z2');
  assert.equal(z2.title, 'renamed archived');
  assert.equal(z2.description, 'long description of Z2');
  assert.equal(z2.history.length, 1);
  assert.equal(z2.decisions.length, 1);
  assert.equal(z2.stub, undefined, 'no stub marker on disk');
  assert.equal(z2.checked, true);
  for (const id of ['Z1', 'Z3', 'A1']) assert.equal(fileText(root, id), before[id]);
  assert.equal(find(st, 'Z2').stub, false, 'the tab now holds the full ticket');
  assert.equal(find(st, 'Z2').description, 'long description of Z2');

  // The whole-tracker save refuses a document holding a stub.
  assert.equal(hasStubTicket(sliced), true);
  assert.equal(hasStubTicket(baseDoc()), false);
});

test('a stub is never created, and a stub change against a full base is refused', () => {
  const doc = baseDoc();
  const { index, tickets } = splitDoc(doc);
  const get = (id) => structuredClone(tickets.get(id) || null);
  assert.throws(() => applyTicketSave(structuredClone(index), get, {
    changes: [{ id: 'N1', base: null, next: { id: 'N1', title: 'x', stub: true } }],
    moves: [{ id: 'N1', from: null, to: 'todo', index: 0 }], removes: [],
  }), /cannot be created/);
  assert.throws(() => applyTicketSave(structuredClone(index), get, {
    changes: [{ id: 'Z1', base: tickets.get('Z1'), next: { ...stubOf(tickets.get('Z1')), title: 'y' } }], moves: [], removes: [],
  }), /stub base/);
});

test('two tabs editing different tickets: both edits survive', async () => {
  const root = makeRoot(baseDoc());
  const text = readTasksText(root);
  const tab1 = loadTab(text, tasksEtag(root));
  wireFetch(root);
  find(tab1, 'A1').title = 'tab one';
  assert.equal((await ticketIo.saveChangedTickets(tab1)).done, true);

  const tab2 = loadTab(text, null); // loaded before tab one saved
  find(tab2, 'A3').title = 'tab two';
  const moved = tab2.tasks.todo.splice(3, 1)[0]; // and moves A4 to Done
  moved.section = 'done';
  tab2.tasks.done.push(moved);
  const r = await ticketIo.saveChangedTickets(tab2);
  assert.equal(r.done, true);
  const doc = readTasksDoc(root);
  const byId = Object.fromEntries(doc.sections.flatMap(s => s.tasks.map(t => [t.id, { t, s: s.id }])));
  assert.equal(byId.A1.t.title, 'tab one', 'first tab kept');
  assert.equal(byId.A3.t.title, 'tab two');
  assert.equal(byId.A4.s, 'done');
});

test('the same ticket edited in two places merges field by field', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  // A `ch` write lands after the tab loaded: a description on A1.
  const doc = readTasksDoc(root);
  doc.sections[0].tasks[0].description = 'from the CLI';
  writeTasksDoc(root, doc);
  wireFetch(root);
  find(st, 'A1').title = 'from the tab';
  const r = await ticketIo.saveChangedTickets(st);
  assert.equal(r.done, true);
  assert.equal(r.merged, true);
  const a1 = fileJson(root, 'A1');
  assert.equal(a1.title, 'from the tab');
  assert.equal(a1.description, 'from the CLI');
  assert.equal(find(st, 'A1').description, 'from the CLI', 'the merged ticket is back in the tab');
  assert.notEqual(httpLoader.getLastTaskEtag(), tasksEtag(root), 'not clean: the next poll refetches');
});

test('a reorder ends in the tab order, and a ticket `ch` appended meanwhile survives', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  const doc = readTasksDoc(root);
  doc.sections[0].tasks.push(full('A6'));
  writeTasksDoc(root, doc);
  const order = ['A5', 'A1', 'A3', 'A2', 'A4'];
  st.tasks.todo = order.map(id => find(st, id));
  const log = wireFetch(root);
  assert.equal((await ticketIo.saveChangedTickets(st)).done, true);
  assert.deepEqual(log[0].body.changes, [], 'a reorder sends no ticket');
  assert.ok(log[0].body.moves.length <= 2, 'only the tickets off the longest in-order run move');
  const index = JSON.parse(fs.readFileSync(indexPath(root), 'utf8'));
  assert.deepEqual(index.sections[0].tasks, [...order, 'A6']);
});

test('a ticket `ch` wrote without default fields saves on the fast path, not the merge', async () => {
  const doc = baseDoc();
  doc.sections[0].tasks[0] = { id: 'A1', title: 'bare' };
  const root = makeRoot(doc);
  const st = loadTab(readTasksText(root), tasksEtag(root));
  wireFetch(root);
  find(st, 'A1').title = 'bare, edited';
  const r = await ticketIo.saveChangedTickets(st);
  assert.deepEqual(r, { done: true, merged: false });
  assert.deepEqual(fileJson(root, 'A1'), serializeTicketRow(find(st, 'A1')));
  assert.equal(httpLoader.getLastTaskEtag(), tasksEtag(root), 'clean: the tab holds the store, the next poll is a 304');
});

test('new ticket, removal and a meta change in one save', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  const fresh = loadTasksJson(docText({ sections: [{ id: 'todo', name: 'To do', tasks: [full('N1')] }] })).tasks.todo[0];
  st.tasks.todo.splice(1, 0, fresh);
  st.tasks.todo = st.tasks.todo.filter(t => t.taskId !== 'A3');
  st.meta.dailyPlan = { date: '2026-12-10', taskIds: [], carriedIds: [] };
  wireFetch(root);
  assert.equal((await ticketIo.saveChangedTickets(st)).done, true);
  const index = JSON.parse(fs.readFileSync(indexPath(root), 'utf8'));
  assert.deepEqual(index.sections[0].tasks, ['A1', 'N1', 'A2', 'A4', 'A5']);
  assert.equal(fs.existsSync(ticketPath(root, 'A3')), false);
  assert.equal(fileJson(root, 'N1').title, 'title N1');
  assert.equal(index.meta.dailyPlan.date, '2026-12-10');
  // The next save from the same tab starts from what it just saved: nothing left to send.
  const log = wireFetch(root);
  assert.deepEqual(await ticketIo.saveChangedTickets(st), { done: true, merged: false });
  assert.equal(log.length, 0);
});

test('a ticket removed elsewhere and edited here is re-created with our edit; the rest of the save lands', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  const doc = readTasksDoc(root);
  doc.sections[0].tasks.splice(1, 1); // A2 removed elsewhere
  writeTasksDoc(root, doc);
  find(st, 'A1').title = 'x';
  find(st, 'A2').title = 'y';
  wireFetch(root);
  assert.deepEqual(await ticketIo.saveChangedTickets(st), { done: true, merged: true });
  assert.equal(fileJson(root, 'A1').title, 'x');
  assert.equal(fileJson(root, 'A2').title, 'y', 'A2 exists again with our edit');
  const index = JSON.parse(fs.readFileSync(indexPath(root), 'utf8'));
  assert.ok(index.sections[0].tasks.includes('A2'));
});

test('a ticket created elsewhere under the same id merges field by field', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  const fresh = loadTasksJson(docText({ sections: [{ id: 'todo', name: 'To do', tasks: [full('N1', { title: 'ours', description: 'our words' })] }] })).tasks.todo[0];
  st.tasks.todo.push(fresh);
  // `ch` creates N1 meanwhile, with other fields.
  const doc = readTasksDoc(root);
  doc.sections[0].tasks.push(full('N1', { title: 'theirs', priority: 'high', labels: ['cli'] }));
  writeTasksDoc(root, doc);
  wireFetch(root);
  const r = await ticketIo.saveChangedTickets(st);
  assert.deepEqual(r, { done: true, merged: true });
  const n1 = fileJson(root, 'N1');
  assert.equal(n1.description, 'our words', 'a field only we set');
  assert.deepEqual(n1.labels, ['cli'], 'a field only they set');
  assert.ok(['ours', 'theirs'].includes(n1.title));
  const index = JSON.parse(fs.readFileSync(indexPath(root), 'utf8'));
  assert.equal(index.sections[0].tasks.filter(id => id === 'N1').length, 1, 'placed once');
});

test('a server without the route (not restarted yet) answers unsupported, and is asked again each time', async () => {
  const st = loadTab(docText(baseDoc()));
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { status: 404, ok: false, json: async () => ({}) }; };
  find(st, 'A1').title = 'x';
  assert.deepEqual(await ticketIo.saveChangedTickets(st), { done: false, why: 'unsupported' });
  assert.deepEqual(await ticketIo.saveChangedTickets(st), { done: false, why: 'unsupported' });
  assert.equal(calls, 2);
});

const addSection = (st, id, name) => { st.sections.push({ id, name }); st.tasks[id] = []; };
const indexSections = (root) => JSON.parse(fs.readFileSync(indexPath(root), 'utf8')).sections.map(s => ({ id: s.id, name: s.name }));

test('adding a section saves through /api/tickets', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  addSection(st, 'later', 'Later');
  const log = wireFetch(root);
  assert.equal((await ticketIo.saveChangedTickets(st)).done, true);
  assert.equal(log.length, 1);
  assert.deepEqual(indexSections(root).map(s => s.id), ['todo', 'done', 'archive', 'later']);
  assert.equal(indexSections(root)[3].name, 'Later');
});

test('renaming and reordering sections save through /api/tickets', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  st.sections[0].name = 'Renamed';
  const [doneSec] = st.sections.splice(1, 1);
  st.sections.unshift(doneSec);
  const log = wireFetch(root);
  assert.equal((await ticketIo.saveChangedTickets(st)).done, true);
  assert.equal(log.length, 1);
  assert.deepEqual(indexSections(root), [{ id: 'done', name: 'Done' }, { id: 'todo', name: 'Renamed' }, { id: 'archive', name: 'Archive' }]);
});

test('a section renamed on disk meanwhile stands over our rename', async () => {
  const root = makeRoot(baseDoc());
  const st = loadTab(readTasksText(root), tasksEtag(root));
  const doc = readTasksDoc(root);
  doc.sections[0].name = 'Disk name';
  writeTasksDoc(root, doc);
  st.sections[0].name = 'Our name';
  wireFetch(root);
  assert.equal((await ticketIo.saveChangedTickets(st)).done, true);
  assert.equal(indexSections(root)[0].name, 'Disk name');
});

test('single-file layout: the per-ticket save rewrites the one file', async () => {
  const root = makeRoot(baseDoc(), 'single');
  const st = loadTab(fs.readFileSync(path.join(root, 'tasks.json'), 'utf8'));
  wireFetch(root);
  find(st, 'D1').title = 'done, edited';
  assert.equal((await ticketIo.saveChangedTickets(st)).done, true);
  const doc = JSON.parse(fs.readFileSync(path.join(root, 'tasks.json'), 'utf8'));
  assert.equal(doc.sections[1].tasks[0].title, 'done, edited');
  assert.equal(doc.sections[2].tasks[0].description, 'long description of Z1');
  assert.equal(fs.existsSync(path.join(root, 'tasks.d')), false);
});

const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
function request(port, method, urlPath, body, auth = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: { 'Content-Type': 'application/json', ...auth } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('serve.js: POST /api/tickets saves one ticket; the whole-tracker save refuses stubs', async () => {
  const root = makeRoot(baseDoc());
  fs.writeFileSync(path.join(root, 'config.json'), '{}');
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(REPO_ROOT, 'serve.js'), String(port)], { env: { ...process.env, CH_HOME: root }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) {
      try { await request(port, 'GET', '/api/memory-manifest'); break; } catch { await new Promise(r => setTimeout(r, 100)); }
    }
    const auth = tokenHeaders(root);
    const base = fileJson(root, 'A1');
    const ok = await request(port, 'POST', '/api/tickets', JSON.stringify({
      changes: [{ id: 'A1', base, next: { ...base, title: 'over http' } }], moves: [], removes: [],
    }), auth);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(fileJson(root, 'A1').title, 'over http');

    const sliced = readTasksDoc(root);
    sliced.sections[2].tasks = sliced.sections[2].tasks.map(stubOf);
    const refused = await request(port, 'POST', '/api/save', JSON.stringify({ path: 'tasks.json', content: docText(sliced) }), auth);
    assert.equal(refused.status, 400, refused.text);
    assert.equal(fileJson(root, 'Z1').description, 'long description of Z1');
  } finally {
    child.kill();
  }
});

test('free notes added in the tab and by `ch` meanwhile both survive the per-ticket save (PRO121 on the top path)', async () => {
  const { addFreeNote } = await import('../../shared/review-notes.js');
  const doc = baseDoc();
  doc.meta = { dailyPlan: { date: null, taskIds: [], carriedIds: [] }, projects: [{ id: 'bakery', prefix: 'BKR' }] };
  const root = makeRoot(doc);
  const st = loadTab(readTasksText(root), tasksEtag(root));
  const onDisk = readTasksDoc(root);
  addFreeNote(onDisk, { text: 'from the CLI', project: 'bakery', now: '2026-10-01T10:00:00.000Z' });
  writeTasksDoc(root, onDisk);
  addFreeNote({ meta: st.meta }, { text: 'from the box', project: 'bakery', now: '2026-10-01T10:00:01.000Z' });
  wireFetch(root);
  const r = await ticketIo.saveChangedTickets(st);
  assert.equal(r.done, true);
  const index = JSON.parse(fs.readFileSync(indexPath(root), 'utf8'));
  assert.deepEqual(index.meta.freeNotes.map(n => n.text).sort(), ['from the CLI', 'from the box']);
});

// review-state-loss: a tick on an archived ticket's needs-tal line is edited on its stub, whose `result` holds
// only `unverified`. Those removals must reach the stored result; the stub's result must never replace it.
const LINES = ['needs-tal: taste: one', 'needs-tal: taste: two'];
const storedResult = { at: '2026-01-03T00:00:00.000Z', shipped: ['built it'], unverified: LINES };
const stubSave = (edit) => {
  const stored = archived('Z1');
  stored.result = JSON.parse(JSON.stringify(storedResult));
  const base = { ...stubOf(stored), result: { unverified: [...LINES] } };
  const next = JSON.parse(JSON.stringify(base));
  edit(next);
  const index = { version: 1, sections: [{ id: 'archive', name: 'Archive', tasks: ['Z1'] }] };
  const out = applyTicketSave(index, () => JSON.parse(JSON.stringify(stored)), { changes: [{ id: 'Z1', base, next }] });
  return out.writes.get('Z1');
};

test('a needs-tal line removed on an archive stub is removed from the stored result', () => {
  const written = stubSave((t) => { t.result.unverified = [LINES[1]]; });
  assert.deepEqual(written.result, { ...storedResult, unverified: [LINES[1]] });
  assert.equal(written.description, 'long description of Z1');
});

test('removing the last lines on a stub keeps the rest of the stored result', () => {
  const written = stubSave((t) => { delete t.result.unverified; });
  assert.deepEqual(written.result, { at: storedResult.at, shipped: storedResult.shipped });
});

test('another edit of a stub leaves the stored result alone', () => {
  const written = stubSave((t) => { t.title = 'renamed'; });
  assert.equal(written.title, 'renamed');
  assert.deepEqual(written.result, storedResult);
});

// ---- the `sections` op of applyTicketSave, directly (PRO197) ----

const secIndex = () => ({
  version: 1,
  sections: [{ id: 'a', name: 'A', tasks: ['A1'] }, { id: 'b', name: 'B', tasks: [] }, { id: 'c', name: 'C', tasks: [] }],
});
const secList = (index) => index.sections.map(s => `${s.id}:${s.name}`);
const L = (...xs) => xs.map(([id, name]) => ({ id, name }));
const BASE3 = L(['a', 'A'], ['b', 'B'], ['c', 'C']);
const runSections = (index, sections) => applyTicketSave(index, () => null, { changes: [], moves: [], removes: [], sections });

test('sections op: a new section is added at the end of the list it was put in', () => {
  const index = secIndex();
  const out = runSections(index, { base: BASE3, next: [...BASE3, ...L(['d', 'D'])] });
  assert.deepEqual(secList(out.index || index), ['a:A', 'b:B', 'c:C', 'd:D']);
  assert.equal(out.clean, true);
});

test('sections op: a rename is taken', () => {
  const index = secIndex();
  const out = runSections(index, { base: BASE3, next: L(['a', 'A2'], ['b', 'B'], ['c', 'C']) });
  assert.deepEqual(secList(out.index || index), ['a:A2', 'b:B', 'c:C']);
  assert.equal(out.clean, true);
});

test('sections op: the new order is taken', () => {
  const index = secIndex();
  const out = runSections(index, { base: BASE3, next: L(['c', 'C'], ['a', 'A'], ['b', 'B']) });
  assert.deepEqual(secList(out.index || index), ['c:C', 'a:A', 'b:B']);
  assert.equal(out.clean, true);
});

test('sections op: a rename made on disk stands (clean false)', () => {
  const index = secIndex();
  index.sections[0].name = 'Disk';
  const out = runSections(index, { base: BASE3, next: L(['a', 'Ours'], ['b', 'B'], ['c', 'C']) });
  assert.deepEqual(secList(out.index || index), ['a:Disk', 'b:B', 'c:C']);
  assert.equal(out.clean, false);
});

test('sections op: a reorder made on disk stands (clean false)', () => {
  const index = secIndex();
  index.sections = [index.sections[2], index.sections[0], index.sections[1]]; // disk: c a b
  const out = runSections(index, { base: BASE3, next: L(['b', 'B'], ['a', 'A'], ['c', 'C']) });
  assert.deepEqual(secList(out.index || index), ['c:C', 'a:A', 'b:B']);
  assert.equal(out.clean, false);
});

test('sections op: never removes a section', () => {
  const index = secIndex();
  runSections(index, { base: BASE3, next: L(['a', 'A']) });
  assert.deepEqual(secList(index), ['a:A', 'b:B', 'c:C']);
});

test('sections op: bad input is a 400', () => {
  for (const bad of [{}, { base: BASE3 }, { base: 'x', next: BASE3 }, { base: BASE3, next: [{ id: 'a' }] }, { base: BASE3, next: [null] }]) {
    assert.throws(() => runSections(secIndex(), bad), (e) => e.status === 400);
  }
});
