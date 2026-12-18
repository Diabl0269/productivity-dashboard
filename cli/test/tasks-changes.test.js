/**
 * cli/test/tasks-changes.test.js (PRO167): the dashboard is told which tickets changed.
 *
 * Covers the revision stamp every split write bumps (shared/tasks-files.js), GET /api/tasks/changes
 * (real serve.js, throwaway CH_HOME), the pure patch (shared/tasks-changes.js) and the dashboard poll
 * (dashboard/js/http-loader.js, real server): a change made by another writer reaches the page as one
 * small response, never a whole-tracker fetch.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  writeTasksDoc, readTasksDoc, tasksRev, tasksChangesSince, bumpTasksRev, revPath, REV_LOG_MAX, REV_IDS_MAX,
} from '../../shared/tasks-files.js';
import { patchTasksDoc } from '../../shared/tasks-changes.js';
import { tokenHeaders } from './helpers/token.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '../..');

const tk = (id, extra = {}) => ({
  id, title: `title ${id}`, checked: false, priority: 'medium', type: 'task', created: '2026-01-01', updated: '2026-01-02',
  subtasks: [], ...extra,
});
const baseDoc = () => ({
  version: 1, ticketTypes: [], meta: {},
  sections: [
    { id: 'todo', name: 'Todo', tasks: [tk('T1'), tk('T2')] },
    { id: 'in-progress', name: 'In Progress', tasks: [tk('T3')] },
    { id: 'done', name: 'Done', tasks: [tk('T4')] },
  ],
});
const withDoc = (doc = baseDoc()) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-changes-'));
  fs.writeFileSync(path.join(root, 'config.json'), '{}');
  fs.mkdirSync(path.join(root, 'tasks.d'));
  fs.writeFileSync(path.join(root, 'tasks.d', 'index.json'), '{"sections":[]}');
  writeTasksDoc(root, doc);
  return root;
};
// readTasksDoc hands out the read cache's own objects, so tests copy before they change anything.
const readCopy = (root) => structuredClone(readTasksDoc(root));
const edit = (root, id, fields) => {
  const doc = readCopy(root);
  for (const s of doc.sections) for (const t of s.tasks) if (t.id === id) Object.assign(t, fields);
  writeTasksDoc(root, doc);
};

test('a split write bumps the revision; a write that changes nothing does not', () => {
  const root = withDoc();
  const r0 = tasksRev(root).rev;
  assert.ok(r0 >= 1, 'the first write recorded a revision');
  writeTasksDoc(root, readCopy(root));
  assert.equal(tasksRev(root).rev, r0, 'same document: no bump');
  edit(root, 'T2', { title: 'new' });
  assert.equal(tasksRev(root).rev, r0 + 1);
  assert.ok(tasksRev(root).at, 'the bump carries a time');
});

test('changes since N returns exactly the edited ticket, and nothing when up to date', () => {
  const root = withDoc();
  const r0 = tasksRev(root).rev;
  assert.deepEqual(tasksChangesSince(root, r0), { rev: r0, changed: [], removed: [] });
  edit(root, 'T2', { title: 'edited' });
  const out = tasksChangesSince(root, r0);
  assert.equal(out.rev, r0 + 1);
  assert.deepEqual(out.changed.map((t) => [t.id, t.title]), [['T2', 'edited']]);
  assert.deepEqual(out.removed, []);
  assert.equal(out.index, undefined, 'section lists did not change: no index');
});

test('a moved, added and removed ticket arrive with the new index; two bumps merge', () => {
  const root = withDoc();
  const r0 = tasksRev(root).rev;
  const before = readCopy(root);
  const doc = readCopy(root);
  const [t1] = doc.sections[0].tasks.splice(0, 1);          // T1 todo -> done
  doc.sections[2].tasks.push(t1);
  doc.sections[0].tasks.push(tk('T9'));                      // new
  writeTasksDoc(root, doc);
  const doc2 = readCopy(root);
  doc2.sections[1].tasks = [];                               // T3 removed
  writeTasksDoc(root, doc2);
  const out = tasksChangesSince(root, r0);
  assert.deepEqual(out.changed.map((t) => t.id).sort(), ['T9']);
  assert.deepEqual(out.removed, ['T3']);
  assert.deepEqual(out.index.sections.map((s) => s.tasks), [['T2', 'T9'], [], ['T4', 'T1']]);
  const patched = patchTasksDoc(before, out);
  assert.deepEqual(patched.sections.map((s) => s.tasks.map((t) => t.id)), [['T2', 'T9'], [], ['T4', 'T1']]);
});

test('patchTasksDoc rebuilds the stored document from the old one plus the changes', () => {
  const root = withDoc();
  const before = readCopy(root);
  const r0 = tasksRev(root).rev;
  edit(root, 'T4', { title: 'four' });
  const doc = readCopy(root);
  doc.sections[0].tasks.push(doc.sections[1].tasks.pop());   // T3 in-progress -> todo
  writeTasksDoc(root, doc);
  const out = tasksChangesSince(root, r0, { fullIds: '*' }); // a page holding everything in full
  assert.deepEqual(patchTasksDoc(before, out), readTasksDoc(root));
  assert.equal(before.sections[3 - 1].tasks[0].title, 'title T4', 'the input document is not modified');
});

test('PRO200 feed: cold tickets come as summaries, hot ones and `fullIds` in full, `*` for all', () => {
  const doc = baseDoc();
  doc.sections[0].tasks[0].description = 'cold text';                 // T1 todo: cold
  doc.sections[0].tasks[1].checks = [{ text: 'look', checked: false }]; // T2 todo: an open check, hot
  doc.sections.push({ id: 'review', name: 'Review', tasks: [tk('R1', { type: 'epic' })] });
  doc.sections[0].tasks.push(tk('K1', { parentId: 'R1', description: 'child of a review ticket' }));
  const root = withDoc(doc);
  const r0 = tasksRev(root).rev;
  for (const id of ['T1', 'T2', 'T3', 'K1']) edit(root, id, { title: `new ${id}` });
  const byId = (out) => new Map(out.changed.map((t) => [t.id, t]));
  const cold = byId(tasksChangesSince(root, r0));
  assert.equal(cold.get('T1').stub, true, 'cold: a summary');
  assert.equal(cold.get('T1').title, 'new T1', 'the summary carries the change');
  assert.equal(cold.get('T1').description, undefined);
  assert.equal(cold.get('T2').stub, undefined, 'an open check: full');
  assert.equal(cold.get('T3').stub, undefined, 'in progress: full');
  assert.equal(cold.get('K1').description, 'child of a review ticket', 'under a review ticket: full');
  const held = byId(tasksChangesSince(root, r0, { fullIds: ['T1'] }));
  assert.equal(held.get('T1').description, 'cold text', 'the page holds T1 in full: it comes in full');
  const all = byId(tasksChangesSince(root, r0, { fullIds: '*' }));
  assert.ok([...all.values()].every((t) => !t.stub));
});

test('PRO200 feed: a ticket hot at load that turns cold keeps coming in full while the page names it', () => {
  const doc = baseDoc(); // T3 is in progress: hot, so the page loaded it in full
  const root = withDoc(doc);
  const r0 = tasksRev(root).rev;
  const moved = readCopy(root);
  const t3 = moved.sections[1].tasks.pop();
  t3.description = 'written after it left in progress';
  moved.sections[0].tasks.push(t3); // the CLI moves it to todo (cold) and edits it
  writeTasksDoc(root, moved);
  const out = tasksChangesSince(root, r0, { fullIds: ['T1', 'T2', 'T3', 'T4'] });
  const got = out.changed.find((t) => t.id === 'T3');
  assert.equal(got.stub, undefined);
  assert.equal(got.description, 'written after it left in progress');
});

test('reset: unknown or future since, a log that no longer reaches back, an unlistable bump, single layout', () => {
  const root = withDoc();
  const rev = tasksRev(root).rev;
  assert.equal(tasksChangesSince(root, NaN).reset, true);
  assert.equal(tasksChangesSince(root, rev + 5).reset, true, 'a counter from the future (restored older store)');

  // A log capped at REV_LOG_MAX: a client behind the oldest entry reloads.
  for (let i = 0; i < REV_LOG_MAX + 3; i++) bumpTasksRev(root, { ids: ['T1'] });
  assert.equal(tasksChangesSince(root, rev).reset, true);
  assert.equal(tasksChangesSince(root, tasksRev(root).rev - 2).reset, undefined, 'recent enough: answered');

  const before = tasksRev(root).rev;
  bumpTasksRev(root, { ids: Array.from({ length: REV_IDS_MAX + 1 }, (_, i) => `T${i + 1}`) });
  assert.equal(tasksChangesSince(root, before).reset, true, 'too many to list');

  const single = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-changes-single-'));
  fs.writeFileSync(path.join(single, 'tasks.json'), JSON.stringify(baseDoc()));
  assert.equal(tasksChangesSince(single, 0).reset, true);
});

test('a damaged rev file starts again from 0 instead of failing writes', () => {
  const root = withDoc();
  fs.writeFileSync(revPath(root), '{not json');
  edit(root, 'T1', { title: 'x' });
  assert.equal(tasksRev(root).rev, 1);
});

// ---- real server -------------------------------------------------------------------------

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
function request(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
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

test('serve.js: /tasks.json carries X-Tasks-Rev and /api/tasks/changes answers from it', async () => {
  const root = withDoc();
  await withServer(root, async (port) => {
    const first = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'identity' } });
    const rev = Number(first.headers['x-tasks-rev']);
    assert.equal(rev, tasksRev(root).rev);

    const quiet = JSON.parse((await request(port, 'GET', `/api/tasks/changes?since=${rev}`)).text);
    assert.deepEqual(quiet, { rev, changed: [], removed: [] });

    edit(root, 'T3', { title: 'from ch' });
    const res = await request(port, 'GET', `/api/tasks/changes?since=${rev}`);
    const out = JSON.parse(res.text);
    assert.deepEqual(out.changed.map((t) => t.title), ['from ch']);
    assert.ok(res.text.length < 1500, 'a small response');
    assert.ok(out.etag && out.etagGz, 'the tags the whole document now has');
    const full = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(full.headers.etag, out.etag);

    assert.equal(JSON.parse((await request(port, 'GET', '/api/tasks/changes?since=banana')).text).reset, true);
  });
});

test('serve.js: a per-ticket save answers with the new revision', async () => {
  const root = withDoc();
  await withServer(root, async (port) => {
    const first = await request(port, 'GET', '/tasks.json', { headers: { 'Accept-Encoding': 'identity' } });
    const base = JSON.parse(first.text).sections[0].tasks[0];
    const body = JSON.stringify({ baseEtag: first.headers.etag, changes: [{ id: 'T1', base, next: { ...base, title: 'saved' } }], moves: [], removes: [] });
    const res = await request(port, 'POST', '/api/tickets', { headers: { 'Content-Type': 'application/json', ...tokenHeaders(root) }, body });
    assert.equal(res.status, 200, res.text);
    assert.equal(JSON.parse(res.text).rev, tasksRev(root).rev);
  });
});

test('dashboard poll: a change from another writer arrives as one small request, no whole-tracker fetch', async () => {
  const root = withDoc();
  const loader = await import(path.join(REPO_ROOT, 'dashboard', 'js', 'http-loader.js'));
  await withServer(root, async (port) => {
    const real = globalThis.fetch;
    const seen = [];
    globalThis.fetch = (u, opts) => {
      const p = String(u).replace(/^\.\.\//, '/');
      seen.push(p.split('?')[0]);
      return real(`http://127.0.0.1:${port}${p.startsWith('/') ? p : '/' + p}`, opts);
    };
    try {
      const loaded = await loader.loadTasksViaHttp();
      assert.equal(loader.getLastTaskRev(), tasksRev(root).rev);
      assert.ok(loaded.parsed.sections.length);
      seen.length = 0;

      const updates = [];
      const feeds = [];
      loader.startHttpTaskWatching((parsed) => updates.push(parsed), { intervalMs: 40, onChanges: (f) => feeds.push(f) });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(feeds.length, 0, 'nothing changed: no feed');
      edit(root, 'T3', { title: 'changed elsewhere' });
      for (let i = 0; i < 50 && !feeds.length; i++) await new Promise((r) => setTimeout(r, 40));
      loader.stopHttpTaskWatching();

      assert.equal(feeds.length, 1);
      assert.equal(updates.length, 0, 'the feed replaces the whole-document update');
      const titles = feeds[0].changed.map((t) => t.title);
      assert.ok(titles.includes('changed elsewhere'));
      assert.equal(loader.getLastTaskRev(), tasksRev(root).rev);
      assert.ok(!seen.includes('/tasks.json'), `the whole tracker was not fetched (saw ${[...new Set(seen)]})`);
      assert.ok(seen.every((u) => u === '/api/tasks/changes'));
    } finally {
      globalThis.fetch = real;
    }
  });
});

test('dashboard poll: an older server (404) falls back to the whole-document poll', async () => {
  const root = withDoc();
  const loader = await import(path.join(REPO_ROOT, 'dashboard', 'js', 'http-loader.js'));
  await withServer(root, async (port) => {
    const real = globalThis.fetch;
    const seen = [];
    globalThis.fetch = (u, opts) => {
      const p = String(u).replace(/^\.\.\//, '/');
      seen.push(p.split('?')[0]);
      if (p.startsWith('/api/tasks/changes')) return Promise.resolve(new Response('Not found', { status: 404 }));
      return real(`http://127.0.0.1:${port}${p}`, opts);
    };
    try {
      await loader.loadTasksViaHttp();
      const updates = [];
      loader.startHttpTaskWatching((parsed) => updates.push(parsed), { intervalMs: 40, onChanges: () => {} });
      edit(root, 'T1', { title: 'old server path' });
      for (let i = 0; i < 60 && !updates.length; i++) await new Promise((r) => setTimeout(r, 40));
      loader.stopHttpTaskWatching();
      assert.equal(updates.length, 1);
      assert.ok(Object.values(updates[0].tasks).flat().some((t) => t.title === 'old server path'));
      assert.ok(seen.includes('/tasks.json'));
    } finally {
      globalThis.fetch = real;
    }
  });
});
