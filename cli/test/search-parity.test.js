// PRO148: the old main-tab Search page is retired in favour of Home > Tickets. This is the parity table: every
// capability the Search page had, and the proof that Tickets has it. Pure capabilities are asserted by calling
// filterRows (shared/home-ticket-rows.js) on a synthetic tracker; UI wiring (URL, `/` key, no Search tab, archive
// loading) is asserted against the source here and driven for real in dashboard/e2e/tickets-filters.e2e.js
// and dashboard/e2e/live-slice.e2e.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ticketRows, filterRows } from '../../shared/home-ticket-rows.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const NOW = Date.parse('2026-12-10T12:00:00Z');
const day = n => new Date(NOW - n * 86400000).toISOString().slice(0, 10);

const tk = (id, extra) => ({ id, title: `Ticket ${id}`, type: 'task', checked: false, created: day(40), updated: day(40), labels: [], ...extra });
const doc = {
  meta: {},
  sections: [
    { id: 'todo', tasks: [
      tk('A1', { type: 'epic', title: 'Billing epic', project: 'shop', labels: ['auth', 'model:opus'] }),
      tk('A2', { title: 'Fix login', parentId: 'A1', project: 'shop', labels: ['auth-bug'], assignee: 'dana', description: 'Rotate the zebra token', type: 'bug', priority: 'high', energy: 'low', dueDate: day(2), custom: { sprint: 'S12' } }),
      tk('A3', { title: 'Plain', project: 'blog', model: 'sonnet-4', updated: day(1), created: day(3) }),
      tk('A4', { title: 'Waits on the plain one', blockedBy: ['A3'], project: 'blog' }),
      tk('A5', { title: 'Flagged blocked', blocked: true }),
      tk('A6', { title: 'Has a check', checks: [{ text: 'It prints', checked: false }], updated: day(10) }),
      tk('A7', { title: 'Has a note', reviewNotes: [{ n: 1, at: '2026-12-01T10:00:00Z', text: 'font small', kind: 'fix', state: 'new' }] }),
    ] },
    { id: 'done', tasks: [tk('D1', { title: 'Finished thing', checked: true, labels: ['auth'], project: 'shop' })] },
    { id: 'archive', tasks: [tk('Z1', { title: 'Old archived pomegranate', checked: true, description: 'quince marker' })] },
  ],
};
const rows = ticketRows(doc, null, {}, {});
const ids = async (f) => {
  return filterRows(rows, { now: NOW, ...f }).map(r => r.id).sort();
};

test('free text: title, description, id, labels, project, assignee, model', async () => {
  assert.deepEqual(await ids({ text: 'login' }), ['A2'], 'title');
  assert.deepEqual(await ids({ text: 'zebra' }), ['A2'], 'description');
  assert.deepEqual(await ids({ text: 'a3' }), ['A3'], 'id');
  assert.deepEqual(await ids({ text: 'auth-bug' }), ['A2'], 'labels');
  assert.deepEqual(await ids({ text: 'blog' }), ['A3', 'A4'], 'project');
  assert.deepEqual(await ids({ text: 'dana' }), ['A2'], 'assignee');
  assert.deepEqual(await ids({ text: 'sonnet' }), ['A3'], 'model');
});

test('free text words are ANDed', async () => {
  assert.deepEqual(await ids({ text: 'fix zebra' }), ['A2']);
  assert.deepEqual(await ids({ text: 'fix blog' }), []);
});

test('query tokens: id:, key:, label:, project:, type:, status:, model:', async () => {
  assert.deepEqual(await ids({ text: 'id:A2' }), ['A2'], 'id:');
  assert.deepEqual(await ids({ text: 'key:a3' }), ['A3'], 'key:');
  assert.deepEqual(await ids({ text: 'id:A' }), [], 'id: is exact');
  assert.deepEqual(await ids({ text: 'label:auth' }), ['A1', 'A2'], 'label: contains');
  assert.deepEqual(await ids({ text: 'project:blog' }), ['A3', 'A4'], 'project: exact');
  assert.deepEqual(await ids({ text: 'project:bl' }), [], 'project: is exact');
  assert.deepEqual(await ids({ text: 'type:bug' }), ['A2'], 'type:');
  assert.deepEqual(await ids({ text: 'status:todo type:epic' }), ['A1'], 'status: and tokens are ANDed');
  assert.deepEqual(await ids({ text: 'model:sonnet' }), ['A3'], 'model: contains');
  assert.deepEqual(await ids({ text: 'model:opus' }), ['A1'], 'model: from a model: label');
  assert.deepEqual(await ids({ text: 'label:auth project:shop zebra' }), ['A2'], 'tokens plus free text');
  assert.deepEqual(await ids({ text: 'nope:thing' }), [], 'an unknown token is plain text');
});

test('facets: label, project, blocked, parent, epic, assignee, priority, energy', async () => {
  assert.deepEqual(await ids({ label: 'auth' }), ['A1'], 'label menu (exact)');
  assert.deepEqual(await ids({ project: 'blog' }), ['A3', 'A4'], 'project menu');
  assert.deepEqual(await ids({ blocked: true }), ['A4', 'A5'], 'blocked: flagged or waiting on an open ticket');
  assert.deepEqual(await ids({ text: 'is:blocked' }), ['A4', 'A5'], 'is:blocked');
  assert.deepEqual(await ids({ text: 'has:parent' }), ['A2'], 'has parent');
  assert.deepEqual(await ids({ text: 'epic:A1' }), ['A1', 'A2'], 'under an epic');
  assert.deepEqual(await ids({ text: 'assignee:dana' }), ['A2'], 'assignee');
  assert.deepEqual(await ids({ text: 'priority:high' }), ['A2'], 'priority');
  assert.deepEqual(await ids({ text: 'energy:low' }), ['A2'], 'energy');
  assert.deepEqual(await ids({ text: 'is:stale' }), ['A1', 'A2', 'A4', 'A5', 'A7'], 'stale: untouched for 14 days in To do');
});

test('facets: due dates and custom fields', async () => {
  assert.deepEqual(await ids({ text: 'has:due' }), ['A2'], 'has a due date');
  assert.deepEqual(await ids({ text: 'due:overdue' }), ['A2'], 'overdue');
  assert.deepEqual(await ids({ text: `due:${day(2)}` }), ['A2'], 'one day');
  assert.deepEqual(await ids({ text: 'due:today' }), [], 'due today');
  assert.deepEqual(await ids({ text: 'sprint:s12' }), ['A2'], 'a custom field by its id');
});

test('new filters: open checks, notes, created and updated ranges', async () => {
  assert.deepEqual(await ids({ hasCheck: true }), ['A6'], 'has open checks');
  assert.deepEqual(await ids({ hasNote: true }), ['A7'], 'has notes');
  assert.deepEqual(await ids({ updated: '7' }), ['A3'], 'updated in the last 7 days');
  assert.deepEqual(await ids({ updated: '30' }), ['A3', 'A6'], 'updated in the last 30 days');
  assert.deepEqual(await ids({ updated: 'older' }), ['A1', 'A2', 'A4', 'A5', 'A7'], 'updated more than 30 days ago');
  assert.deepEqual(await ids({ created: '7' }), ['A3'], 'created in the last 7 days');
  assert.deepEqual(await ids({ created: '30', hasCheck: true }), [], 'filters AND together');
});

test('done and archived tickets are searchable', async () => {
  assert.ok(!(await ids({})).includes('Z1'), 'hidden by default, as on the Tickets view');
  assert.deepEqual(await ids({ showDone: true, text: 'pomegranate' }), ['Z1'], 'with "show done" on: archive title');
  assert.deepEqual(await ids({ showDone: true, text: 'quince' }), ['Z1'], 'archive description (loaded in full)');
  assert.deepEqual(await ids({ text: 'status:archive' }), ['Z1'], 'status:archive finds it without the switch');
  assert.deepEqual(await ids({ text: 'id:D1' }), ['D1'], 'an exact id finds a done ticket without the switch');
  assert.deepEqual(await ids({ text: 'is:done label:auth' }), ['D1']);
});

test('wiring: Tickets searches the archive on the server, keeps filters in the address, claims "/"', () => {
  const home = read('dashboard/js/home-tickets.js');
  assert.match(home, /archive-search\.js/, 'archived tickets are searched on the server when done tickets are searched (PRO201)');
  assert.doesNotMatch(home, /ensureArchiveFull/, 'the whole archive is not downloaded to search it');
  assert.match(home, /data-hm-claims-slash/, '"/" focuses the Tickets filter box');
  assert.match(home, /bar\.focusSearch\(\)/);
  const params = read('shared/home-ticket-params.js');
  for (const k of ['tq', 'tlabel', 'tproject', 'tblocked', 'tcheck', 'tnote', 'tcreated', 'tupdated']) assert.ok(params.includes(`'${k}'`), `${k} is in the address`);
  const bar = read('dashboard/js/home-tickets-bar.js');
  for (const k of ['project', 'label', 'created', 'updated', 'blocked', 'hasCheck', 'hasNote']) assert.ok(bar.includes(k), `the bar has ${k}`);
});

test('wiring: the Search tab is gone and old links land on Home > Tickets', async () => {
  assert.ok(!fs.existsSync(path.join(root, 'dashboard/js/search-page.js')), 'search-page.js is removed');
  const html = read('dashboard/index.html');
  assert.ok(!/searchTabBtn|searchPanel|searchPageInput/.test(html), 'no Search tab button or panel');
  assert.ok(!/search-page\.js/.test(read('dashboard/js/main.js')), 'main.js does not load it');
  const routing = read('dashboard/js/routing.js');
  assert.match(routing, /migrateSearchAddress/, 'old /dashboard/search?q= addresses are carried to ?tq=');
  assert.ok(!/MAIN_TABS = new Set\(\[[^\]]*'search'/.test(routing), "'search' is not a tab");
});
