/**
 * cli/test/ticket-store.test.js (PRO197): the one module views read and write tickets through.
 *
 * Read and write API on a synthetic tracker, the change feed applied ticket by ticket (stub vs full, the
 * index's membership and order), and that rows stay the same objects so open views keep them.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const js = path.join(here, '..', '..', 'dashboard', 'js');
const store = await import(path.join(js, 'ticket-store.js'));
const { loadTasksJson, serializeTicketRow } = await import(path.join(js, 'tasks-json.js'));
const httpLoader = await import(path.join(js, 'http-loader.js'));
const ticketIo = await import(path.join(js, 'tasks-ticket-io.js'));

const full = (id, extra = {}) => ({ id, title: `title ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], ...extra });
const stubOf = (t) => ({ id: t.id, title: t.title, type: t.type, stub: true });
const docOf = (sections) => ({ version: 1, ticketTypes: [], meta: { projects: [] }, sections });
const textOf = (doc) => JSON.stringify(doc, null, 2) + '\n';

let st;
let marked;

function load(doc) {
  const text = textOf(doc);
  ticketIo.resetTicketSave();
  httpLoader.setLastTaskContent(text);
  st = { sections: [], tasks: {}, hasChanges: false };
  marked = [];
  store.resetTicketStore();
  store.initTicketStore({ stateFn: () => st, changedFn: (row) => marked.push(row ? row.taskId : null) });
  store.replaceAll(loadTasksJson(text));
}

function baseDoc() {
  return docOf([
    { id: 'todo', name: 'To do', tasks: [full('A1'), full('A2', { parentId: 'A1', project: 'p' }), full('A3', { parentId: 'A1' })] },
    { id: 'done', name: 'Done', tasks: [full('D1', { checked: true })] },
    { id: 'archive', name: 'Archive', tasks: [stubOf(full('Z1'))] },
  ]);
}

beforeEach(() => load(baseDoc()));

test('replaceAll puts the canonical sections first and makes the missing ones', () => {
  assert.deepEqual(store.sections().map(s => s.id), ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive']);
  assert.equal(store.sections().find(s => s.id === 'review').name.length > 0, true);
  for (const s of store.sections()) assert.ok(Array.isArray(st.tasks[s.id]));
});

test('read API: get, sectionOf, list filters, children, isFull', () => {
  assert.equal(store.get('A2').title, 'title A2');
  assert.equal(store.get('nope'), null);
  assert.equal(store.sectionOf('D1'), 'done');
  assert.deepEqual(store.list({ section: 'todo' }).map(r => r.taskId), ['A1', 'A2', 'A3']);
  assert.deepEqual(store.list({ project: 'p' }).map(r => r.taskId), ['A2']);
  assert.deepEqual(store.list({ filter: (r) => r.checked }).map(r => r.taskId), ['D1']);
  assert.deepEqual(store.children('A1').map(r => r.taskId), ['A2', 'A3']);
  assert.equal(store.isFull('A1'), true);
  assert.equal(store.isFull('Z1'), false, 'an archive stub is not full');
});

test('reads see rows moved by code that does not use the store yet (the index heals)', () => {
  const row = st.tasks.todo.shift();
  st.tasks.done.push(row);
  assert.equal(store.sectionOf('A1'), 'done');
  assert.equal(store.get('A1'), row);
});

test('update changes fields (never id, taskId or section) and marks the ticket changed', () => {
  const seen = [];
  const off = store.subscribe(ids => seen.push(ids));
  const before = store.get('A1');
  store.update('A1', { title: 'new', taskId: 'X9', id: 1, section: 'done' });
  assert.equal(store.get('A1'), before, 'same row object');
  assert.equal(before.title, 'new');
  assert.equal(store.sectionOf('A1'), 'todo');
  assert.deepEqual(marked, ['A1']);
  assert.deepEqual(seen, [['A1']]);
  off();
  assert.equal(store.update('nope', { title: 'x' }), null);
});

test('add, move and remove keep the section arrays the views hold', () => {
  const todo = st.tasks.todo;
  const row = loadTasksJson(textOf(docOf([{ id: 'todo', name: 'To do', tasks: [full('N1')] }]))).tasks.todo[0];
  store.add(row, { section: 'todo', index: 1 });
  assert.equal(st.tasks.todo, todo);
  assert.deepEqual(todo.map(r => r.taskId), ['A1', 'N1', 'A2', 'A3']);
  assert.throws(() => store.add(row, { section: 'todo' }), /already exists/);

  store.move('N1', 'done', 0);
  assert.deepEqual(st.tasks.done.map(r => r.taskId), ['N1', 'D1']);
  assert.equal(store.get('N1').section, 'done');
  store.move('A1', 'done');
  assert.deepEqual(st.tasks.done.map(r => r.taskId), ['N1', 'D1', 'A1']);

  assert.equal(store.remove('A3').taskId, 'A3');
  assert.equal(store.get('A3'), null);
  assert.deepEqual(todo.map(r => r.taskId), ['A2']);
  assert.equal(marked.length, 4);
});

test('add makes a missing custom section after the canonical ones', () => {
  const row = loadTasksJson(textOf(docOf([{ id: 'todo', name: 'To do', tasks: [full('N2')] }]))).tasks.todo[0];
  store.add(row, { section: 'later', sectionName: 'Later' });
  const ids = store.sections().map(s => s.id);
  assert.equal(ids[ids.length - 1], 'later');
  assert.equal(store.sections().at(-1).name, 'Later');
});

test('feed: a changed ticket lands in the same row object, its lists in the same arrays', () => {
  const row = store.get('A1');
  const subtasks = row.subtasks;
  const ids = store.applyFeed({ changed: [full('A1', { title: 'from ch', subtasks: [{ text: 's', checked: false }] })], removed: [] });
  assert.deepEqual(ids, ['A1']);
  assert.equal(store.get('A1'), row);
  assert.equal(row.title, 'from ch');
  assert.equal(row.subtasks, subtasks);
  assert.equal(subtasks.length, 1);
  assert.equal(marked.length, 0, 'the feed is not a local edit');
});

test('feed: a stub never overwrites a full row; a full ticket replaces a stub', () => {
  store.applyFeed({ changed: [stubOf(full('A1', { title: 'stub title' }))] });
  assert.equal(store.get('A1').title, 'title A1');
  assert.equal(store.isFull('A1'), true);

  store.applyFeed({ changed: [full('Z1', { description: 'the whole text' })] });
  assert.equal(store.isFull('Z1'), true);
  assert.equal(store.get('Z1').description, 'the whole text');
});

test('feed: removed tickets leave; the index sets membership and order, new tickets come in', () => {
  const a2 = store.get('A2');
  const index = {
    version: 1, ticketTypes: [], meta: { projects: [] },
    sections: [
      { id: 'todo', name: 'To do', tasks: ['A3', 'N5'] },
      { id: 'done', name: 'Done', tasks: ['D1', 'A2'] },
      { id: 'archive', name: 'Archive', tasks: ['Z1'] },
      { id: 'later', name: 'Later', tasks: [] },
    ],
  };
  const ids = store.applyFeed({ changed: [full('N5')], removed: ['A1'], index });
  assert.equal(store.get('A1'), null);
  assert.deepEqual(st.tasks.todo.map(r => r.taskId), ['A3', 'N5']);
  assert.deepEqual(st.tasks.done.map(r => r.taskId), ['D1', 'A2']);
  assert.equal(store.get('A2'), a2, 'a moved ticket keeps its row');
  assert.equal(a2.section, 'done');
  assert.ok(store.sections().some(s => s.id === 'later'));
  assert.ok(ids.includes('A1') && ids.includes('N5') && ids.includes('A2'));
});

test('feed moves the save base too: the next save sends nothing for what the feed brought', async () => {
  store.applyFeed({ changed: [full('A1', { title: 'from ch' })] });
  const posts = [];
  globalThis.fetch = async (url, init) => { posts.push(JSON.parse(init.body)); return { status: 200, ok: true, json: async () => ({ ok: true, merged: [], kept: [] }) }; };
  assert.deepEqual(await ticketIo.saveChangedTickets(st), { done: true, merged: false });
  // Only the empty canonical sections the page added go out (once); no ticket, no move.
  assert.equal(posts.length, 1);
  assert.deepEqual([posts[0].changes, posts[0].moves, posts[0].removes], [[], [], []]);
  assert.ok(posts[0].sections.next.some(s => s.id === 'inbox'));
  assert.equal(ticketIo.baseCanonOf('A1'), JSON.stringify(serializeTicketRow(store.get('A1'))));
});

test('feed with a stub for a full base ticket leaves the base alone', () => {
  const before = ticketIo.baseCanonOf('A1');
  store.applyFeed({ changed: [stubOf(full('A1'))] });
  assert.equal(ticketIo.baseCanonOf('A1'), before);
});

test('doc(): the tasks.json doc shape Home reads, built from the rows (PRO199)', () => {
  store.update('A2', { description: 'why', checks: [{ text: 'c', checked: false }], asks: [{ key: 'q1', text: 'ask?' }], blocked: true });
  const d = store.doc();
  assert.deepEqual(d.sections.map(s => s.id), store.sections().map(s => s.id));
  const todo = d.sections.find(s => s.id === 'todo').tasks;
  assert.deepEqual(todo.map(t => t.id), ['A1', 'A2', 'A3']);
  const a2 = todo.find(t => t.id === 'A2');
  assert.equal(a2.parentId, 'A1');
  assert.equal(a2.project, 'p');
  assert.equal(a2.description, 'why');
  assert.equal(a2.blocked, true);
  assert.equal(a2.checks.length, 1);
  assert.equal(a2.asks[0].key, 'q1');
  // Short and absent fields come back as the empty form the shared rules expect.
  assert.deepEqual(todo.find(t => t.id === 'A3').labels, []);
  assert.equal(todo.find(t => t.id === 'A3').lane, undefined);
  // The archive stub is listed without long fields.
  const z1 = d.sections.find(s => s.id === 'archive').tasks[0];
  assert.equal(z1.id, 'Z1');
  assert.equal(z1.description, '');
  assert.deepEqual(z1.checks, []);
});

test('doc() follows writes: a move shows in the new section, a removed ticket is gone', () => {
  store.move('A3', 'done');
  store.remove('A2');
  const d = store.doc();
  assert.deepEqual(d.sections.find(s => s.id === 'todo').tasks.map(t => t.id), ['A1']);
  assert.deepEqual(d.sections.find(s => s.id === 'done').tasks.map(t => t.id), ['D1', 'A3']);
});

test('remove then add at the old index restores the order (undo of a delete)', () => {
  const index = store.list({ section: 'todo' }).indexOf(store.get('A2'));
  const row = store.remove('A2');
  assert.equal(store.get('A2'), null);
  store.add(row, { section: 'todo', index });
  assert.deepEqual(store.list({ section: 'todo' }).map(r => r.taskId), ['A1', 'A2', 'A3']);
  assert.equal(store.get('A2'), row);
});

test('serialize() writes the rows back as tasks.json text; replaceAll restores it', () => {
  store.update('A1', { title: 'renamed' });
  const text = store.serialize();
  const parsed = JSON.parse(text);
  assert.equal(parsed.sections.find(s => s.id === 'todo').tasks[0].title, 'renamed');
  store.update('A1', { title: 'later edit' });
  store.replaceAll(loadTasksJson(text));
  assert.equal(store.get('A1').title, 'renamed');
});

test('rowsBySection() is the live map the pure helpers take', () => {
  assert.equal(store.rowsBySection().todo[0], store.get('A1'));
});
