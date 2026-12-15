// PRO197: over HTTP autoSave saves per ticket only (no /api/save). A `ch` write that lands between load and
// save is merged by the server and handed back; a conflict that cannot be settled stops after a few retries
// and leaves the edits flagged unsaved. fetch is wired to the real route handler on a throwaway tasks.d.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeTasksDoc, readTasksDoc, readTasksText, tasksEtag, ticketPath } from '../../shared/tasks-files.js';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', '..', 'dashboard', 'js');
const { handleTicketsSave } = await import(join(here, '..', '..', 'server', 'tickets-route.js'));

const el = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'classList' ? { add() {}, remove() {}, toggle() {} } : k === 'style' ? {} : () => el(),
  set: () => true,
  apply: () => el(),
});

const tk = (id, extra = {}) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', type: 'task', created: '2026-01-01', updated: '2026-01-02', subtasks: [], ...extra });
const fileJson = (root, id) => JSON.parse(fs.readFileSync(ticketPath(root, id), 'utf8'));

function makeRoot() {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'ch-autosave-'));
  fs.mkdirSync(join(root, 'tasks.d', 'tickets'), { recursive: true });
  fs.writeFileSync(join(root, 'tasks.d', 'index.json'), '{}');
  writeTasksDoc(root, {
    version: 1, ticketTypes: [], meta: { projects: [] },
    sections: [
      { id: 'todo', name: 'todo', tasks: [tk('T1'), tk('T2')] },
      { id: 'review', name: 'review', tasks: [tk('T3', { checks: [{ text: 'look', checked: false }] })] },
    ],
  });
  return root;
}

async function setup(root) {
  globalThis.document = { getElementById: () => el(), createElement: () => el(), body: el() };
  globalThis.window = globalThis;
  const io = await import(join(dir, 'tasks-io.js'));
  const { loadTasksJson } = await import(join(dir, 'tasks-json.js'));
  const http = await import(join(dir, 'http-loader.js'));
  const ticketIo = await import(join(dir, 'tasks-ticket-io.js'));
  ticketIo.resetTicketSave();
  const text = readTasksText(root);
  const loaded = loadTasksJson(text);
  const st = { hasChanges: false, sections: loaded.sections, tasks: loaded.tasks, ticketTypes: loaded.ticketTypes, meta: loaded.meta };
  http.setLastTaskContent(text);
  http.setLastTaskEtag(tasksEtag(root));
  io.setIOCallbacks({ stateFn: () => st, renderFn: () => () => {}, parseFn: () => loadTasksJson });
  return { io, st };
}

/** fetch for /api/tickets answered by `answer(init, passThrough)`; anything else is a test failure. */
function wire(root, log, answer) {
  globalThis.fetch = async (url, init) => {
    log.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    if (url !== '/api/tickets') throw new Error(`unexpected fetch ${url}`);
    const real = async () => {
      let status = 0; let out = '';
      const res = { writeHead: (s) => { status = s; }, end: (b) => { out = b; } };
      await handleTicketsSave({}, res, { dataRoot: root, corsHeaders: {}, readBody: async () => init.body });
      return { status, ok: status >= 200 && status < 300, json: async () => JSON.parse(out) };
    };
    return answer ? answer(log.length, real) : real();
  };
}

let io = null;
afterEach(() => { if (io) { io.setIOCallbacks({ stateFn: () => ({ hasChanges: false }), renderFn: () => () => {}, parseFn: () => () => {} }); io.stopWatching?.(); } });

test('a `ch` write between load and save: autoSave saves both sides through /api/tickets, never /api/save', async () => {
  const root = makeRoot();
  const s = await setup(root);
  io = s.io; const { st } = s;
  // A background `ch` write: retitles T2 and adds a ticket.
  const doc = readTasksDoc(root);
  doc.sections[0].tasks[1].title = 'remote title';
  doc.sections[0].tasks.push(tk('T9'));
  writeTasksDoc(root, doc);
  const log = [];
  wire(root, log);

  // Local edit: a review note on T3.
  const t3 = st.tasks.review[0];
  t3.reviewNotes = [{ n: 1, at: '2026-01-01T00:00:00.000Z', text: 'mine', kind: 'fix', state: 'new' }];
  io.markChanged(t3);
  await io.flushAutoSave();

  assert.ok(log.length >= 1 && log.every((l) => l.url === '/api/tickets'), 'no /api/save');
  assert.equal(fileJson(root, 'T3').reviewNotes[0].text, 'mine', 'local note kept');
  assert.equal(fileJson(root, 'T2').title, 'remote title', 'remote edit kept');
  assert.ok(fs.existsSync(ticketPath(root, 'T9')), 'remote ticket kept');
  assert.equal(st.hasChanges, false);
});

test('a ticket edited on both sides: the save merges field by field and the tab shows the merge', async () => {
  const root = makeRoot();
  const s = await setup(root);
  io = s.io; const { st } = s;
  const doc = readTasksDoc(root);
  doc.sections[0].tasks[1].title = 'remote title';
  writeTasksDoc(root, doc);
  const log = [];
  wire(root, log);
  const t2 = st.tasks.todo[1];
  t2.description = 'my words';
  io.markChanged(t2);
  await io.flushAutoSave();
  const stored = fileJson(root, 'T2');
  assert.equal(stored.title, 'remote title');
  assert.equal(stored.description, 'my words');
  assert.equal(st.tasks.todo[1].title, 'remote title', 'state shows the merged result');
  assert.equal(st.hasChanges, false);
});

test('a conflict on every attempt: stops after MAX_CONFLICT_RETRIES + 1 calls, edits stay flagged, no /api/save, no retry timer', async () => {
  const root = makeRoot();
  const s = await setup(root);
  io = s.io; const { st } = s;
  const log = [];
  // Settleable every time (removed elsewhere), so each attempt retries until the retries run out.
  wire(root, log, () => ({ status: 409, ok: false, json: async () => ({ error: 'conflict', conflicts: [{ id: 'T1', reason: 'removed elsewhere' }] }) }));
  st.tasks.todo[0].title = 'edited';
  io.markChanged(st.tasks.todo[0]);
  await io.flushAutoSave();
  assert.equal(log.length, io.MAX_CONFLICT_RETRIES + 1);
  assert.ok(log.every((l) => l.url === '/api/tickets'));
  assert.equal(st.hasChanges, true);
  assert.equal(st.tasks.todo[0].title, 'edited');
});

test('a conflict that cannot be settled stops at once and keeps the edits flagged', async () => {
  const root = makeRoot();
  const s = await setup(root);
  io = s.io; const { st } = s;
  const log = [];
  wire(root, log, () => ({ status: 409, ok: false, json: async () => ({ error: 'conflict', conflicts: [{ id: 'T1', reason: 'something new' }] }) }));
  st.tasks.todo[0].title = 'edited';
  io.markChanged(st.tasks.todo[0]);
  await io.flushAutoSave();
  assert.equal(log.length, 1);
  assert.equal(st.hasChanges, true);
});
