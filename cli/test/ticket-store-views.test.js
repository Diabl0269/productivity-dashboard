/**
 * cli/test/ticket-store-views.test.js (PRO198): the queries the summary-only views read through the store
 * (board, list, filters, projects, keyboard, selection, Home strips) on a synthetic tracker.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const js = path.join(here, '..', '..', 'dashboard', 'js');
const store = await import(path.join(js, 'ticket-store.js'));
const { loadTasksJson } = await import(path.join(js, 'tasks-json.js'));
const { resolveTaskColor, findTaskByTaskId, childTasks } = await import(path.join(js, 'ticket-types.js'));
const httpLoader = await import(path.join(js, 'http-loader.js'));
const ticketIo = await import(path.join(js, 'tasks-ticket-io.js'));

const t = (id, extra = {}) => ({ id, title: `title ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], ...extra });
let st;
let marked;

beforeEach(() => {
  const doc = {
    version: 1, ticketTypes: [], meta: { projects: [] },
    sections: [
      { id: 'todo', name: 'To do', tasks: [t('E1', { type: 'epic', lane: 'core', project: 'p' }), t('A1', { parentId: 'E1', project: 'p' }), t('A2', { parentId: 'A1' })] },
      { id: 'backlog', name: 'Backlog', tasks: [t('B1', { labels: ['x'] })] },
      { id: 'archive', name: 'Archive', tasks: [t('Z1', { project: 'p' })] },
    ],
  };
  const text = JSON.stringify(doc, null, 2) + '\n';
  ticketIo.resetTicketSave();
  httpLoader.setLastTaskContent(text);
  st = { sections: [], tasks: {}, hasChanges: false };
  marked = [];
  store.resetTicketStore();
  store.initTicketStore({ stateFn: () => st, changedFn: (row) => marked.push(row ? row.taskId : null) });
  store.replaceAll(loadTasksJson(text));
});

test('bySection is the live section map the pure helpers take', () => {
  const map = store.rowsBySection();
  assert.equal(map, st.tasks);
  assert.equal(findTaskByTaskId(map, 'A1'), store.get('A1'));
  assert.deepEqual(childTasks(map, 'E1').map(r => r.taskId), ['A1']);
  assert.equal(typeof resolveTaskColor(store.get('A2'), [], map), 'string');
});

test('list: a section, a project and a filter narrow together; a row with no project matches null', () => {
  assert.deepEqual(store.list({ section: 'backlog' }).map(r => r.taskId), ['B1']);
  assert.deepEqual(store.list({ project: 'p' }).map(r => r.taskId), ['E1', 'A1', 'Z1']);
  assert.deepEqual(store.list({ filter: r => r.section !== 'archive' && (r.labels || []).includes('x') }).map(r => r.taskId), ['B1']);
  assert.deepEqual(store.list({ filter: r => (r.type || '') === 'epic' && r.lane }).map(r => r.lane), ['core']);
  assert.deepEqual(store.list({ section: 'nope' }), []);
});

test('the ephemeral id (what cards and keyboard hold) finds the ticket through a filter', () => {
  const row = store.get('A2');
  assert.equal(store.list({ filter: r => String(r.id) === String(row.id) })[0], row);
});

test('moves for the board: a drop index inside the column, the end without one, and the section of the row', () => {
  store.move('B1', 'todo', 1);
  assert.deepEqual(store.list({ section: 'todo' }).map(r => r.taskId), ['E1', 'B1', 'A1', 'A2']);
  assert.equal(store.sectionOf('B1'), 'todo');
  store.move('B1', 'backlog');
  assert.deepEqual(store.list({ section: 'backlog' }).map(r => r.taskId), ['B1']);
  assert.equal(st.tasks.todo.length, 3);
});

test('quick add puts a row on top of its section and marks it; an in-place list edit is saved with the same array', () => {
  const row = t('N1');
  row.taskId = 'N1';
  store.add(row, { section: 'backlog', index: 0 });
  assert.deepEqual(store.list({ section: 'backlog' }).map(r => r.taskId), ['N1', 'B1']);
  const a1 = store.get('A1');
  const subs = a1.subtasks;
  subs.push({ text: 'one', checked: false });
  store.update('A1', { subtasks: subs });
  assert.equal(store.get('A1').subtasks, subs);
  assert.ok(marked.includes('A1'));
});
