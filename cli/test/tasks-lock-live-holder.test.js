/**
 * PRO228: a writer that is still running keeps its lock, however long it takes. The lock used to be taken
 * from anyone who held it for more than 10 s; on a busy machine that let a second writer in, and the first
 * one then saved its older copy over it: new tickets vanished and edits were undone, though both had
 * printed success. All in the split layout (one file per ticket), which is what the real tracker uses.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

import {
  LOCK_FILE, TAKEOVER_FILE, LOCK_REUSED_PID_MS, acquireTasksLock, holdsTasksLock, migrateToSplit, readTasksDoc, releaseTasksLock,
} from '../../shared/tasks-files.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');
const STORE = pathToFileURL(path.resolve(__dirname, '../lib/tasks-store.js')).href;
const FIXTURE_SAMPLE = path.join(__dirname, 'fixtures/tasks.sample.json');

function splitHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-lock-live-'));
  fs.copyFileSync(FIXTURE_SAMPLE, path.join(dir, 'tasks.json'));
  migrateToSplit(dir, { moveSingleTo: path.join(dir, '.backup', 'orig.json') });
  return dir;
}

// A failed assertion must not leave a writer waiting on stdin: that would keep the test file running.
const children = new Set();
afterEach(() => { for (const p of children) p.kill('SIGKILL'); children.clear(); });

function run(dir, args) {
  const p = spawn(process.execPath, args, { env: { ...process.env, CH_HOME: dir }, stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(p);
  const r = { p, out: '', err: '' };
  p.stdout.on('data', (d) => { r.out += d; });
  p.stderr.on('data', (d) => { r.err += d; });
  r.done = new Promise((resolve) => p.on('close', (code) => resolve({ code, out: r.out, err: r.err })));
  return r;
}
const ch = (dir, ...args) => run(dir, [CH_SCRIPT, 'tasks', ...args]);
const add = (dir, title) => ch(dir, 'add', '--no-check-line', 'test fixture', '--no-project', title, '--json');

/** A writer that loads, says so, and saves its edit only when told to. */
function slowWriter(dir, title) {
  const r = run(dir, ['--input-type=module', '-e', `
    import { load, save } from ${JSON.stringify(STORE)};
    const doc = load();
    process.stdout.write('loaded\\n');
    process.stdin.once('data', () => {
      try { doc.sections.flatMap(s => s.tasks)[0].title = ${JSON.stringify(title)}; save(doc); process.stdout.write('saved\\n'); process.exit(0); }
      catch (e) { process.stderr.write(e.message); process.exit(3); }
    });`]);
  r.loaded = new Promise((resolve) => r.p.stdout.on('data', () => { if (r.out.includes('loaded')) resolve(); }));
  r.finish = () => { r.p.stdin.end('go'); return r.done; };
  return r;
}
const backdate = (file, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(file, t, t); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const titles = (dir) => readTasksDoc(dir).sections.flatMap((s) => s.tasks.map((t) => t.title));
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

test('a slow writer that is still running keeps the lock: its edit and the other writer\'s new ticket both stay', async () => {
  const dir = splitHome();
  const slow = slowWriter(dir, 'Edited by the slow writer');
  await slow.loaded;
  backdate(path.join(dir, LOCK_FILE), 60_000); // as if it had been working for a minute
  const other = add(dir, 'Added meanwhile');
  let otherDone = false;
  other.done.then(() => { otherDone = true; });
  await sleep(1500);
  assert.equal(otherDone, false, 'the second writer waits for the first');
  assert.equal((await slow.finish()).code, 0);
  assert.equal((await other.done).code, 0, other.err);
  const now = titles(dir);
  assert.ok(now.includes('Added meanwhile'), 'the new ticket is still there');
  assert.ok(now.includes('Edited by the slow writer'), 'the slow edit is there too');
});

test('a writer that lost its lock says so and writes nothing', async () => {
  const dir = splitHome();
  const slow = slowWriter(dir, 'Stale edit');
  await slow.loaded;
  fs.writeFileSync(path.join(dir, LOCK_FILE), `${process.pid} someone-else`);
  const before = titles(dir);
  const res = await slow.finish();
  assert.equal(res.code, 3);
  assert.match(res.err, /nothing was saved/);
  assert.doesNotMatch(res.out, /saved/);
  assert.deepEqual(titles(dir), before);
  assert.equal(fs.readFileSync(path.join(dir, LOCK_FILE), 'utf8'), `${process.pid} someone-else`, 'the other lock is left alone');
});

test('save without load is refused: a command that reads without the lock cannot write', async () => {
  const dir = splitHome();
  const res = await run(dir, ['--input-type=module', '-e', `
    import { read, save } from ${JSON.stringify(STORE)};
    try { save(read()); } catch (e) { process.stderr.write(e.message); process.exit(3); }`]).done;
  assert.equal(res.code, 3);
  assert.match(res.err, /nothing was saved/);
});

test('the lock of a dead process is taken over at once, by one waiter at a time', async () => {
  const dir = splitHome();
  fs.writeFileSync(path.join(dir, LOCK_FILE), `${deadPid()} dead`);
  const before = titles(dir).length;
  const N = 10;
  const res = await Promise.all(Array.from({ length: N }, (_, i) => add(dir, `Waiter ${i}`).done));
  for (const r of res) assert.equal(r.code, 0, r.err);
  assert.equal(titles(dir).length, before + N);
  assert.equal(fs.existsSync(path.join(dir, LOCK_FILE)), false);
  assert.equal(fs.existsSync(path.join(dir, TAKEOVER_FILE)), false);
});

test('a takeover cut short does not block the next writer', () => {
  const dir = splitHome();
  const pid = deadPid();
  fs.writeFileSync(path.join(dir, LOCK_FILE), `${pid} dead`);
  fs.writeFileSync(path.join(dir, TAKEOVER_FILE), `${pid} dead`);
  acquireTasksLock(dir, { waitMs: 2000 });
  assert.equal(holdsTasksLock(dir), true);
  releaseTasksLock(dir);
});

test('a very old lock whose pid is in use again (the pid was reused) is taken over', () => {
  const dir = splitHome();
  const lock = path.join(dir, LOCK_FILE);
  fs.writeFileSync(lock, `${process.ppid} old`);
  assert.throws(() => acquireTasksLock(dir, { waitMs: 50 }), /locked by another/);
  backdate(lock, LOCK_REUSED_PID_MS + 60_000);
  acquireTasksLock(dir, { waitMs: 50 });
  releaseTasksLock(dir);
});

test('reading never waits for a writer', async () => {
  const dir = splitHome();
  const slow = slowWriter(dir, 'x');
  await slow.loaded;
  const id = readTasksDoc(dir).sections.flatMap((s) => s.tasks)[0].id;
  const lock = fs.readFileSync(path.join(dir, LOCK_FILE), 'utf8');
  for (const args of [['get', id], ['list'], ['ready'], ['next-id'], ['checks'], ['notes'], ['dump']]) {
    const res = await ch(dir, ...args).done;
    assert.notEqual(res.code, 2, `${args.join(' ')}: ${res.err}`);
    assert.doesNotMatch(res.err, /locked by another/);
    assert.equal(fs.readFileSync(path.join(dir, LOCK_FILE), 'utf8'), lock, `${args.join(' ')} left the writer's lock alone`);
  }
  await slow.finish();
});

test('a read in the middle of a save waits for it instead of calling the tracker broken', async () => {
  const dir = splitHome();
  // The first half of a save that adds a parent and links a ticket to it: the ticket file is written, the index is not.
  const indexFile = path.join(dir, 'tasks.d', 'index.json');
  const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const id = index.sections.flatMap((s) => s.tasks)[0];
  const file = (t) => path.join(dir, 'tasks.d', 'tickets', `${t}.json`);
  const ticket = JSON.parse(fs.readFileSync(file(id), 'utf8'));
  acquireTasksLock(dir);
  fs.writeFileSync(file('T9001'), JSON.stringify({ id: 'T9001', title: 'New blocker', checked: false, priority: 'medium', created: '2026-01-12', updated: null, subtasks: [] }));
  fs.writeFileSync(file(id), JSON.stringify({ ...ticket, blockedBy: ['T9001'] }));
  const reader = ch(dir, 'get', id, '--json');
  await sleep(1500);
  index.sections[0].tasks.push('T9001');
  fs.writeFileSync(indexFile, JSON.stringify(index));
  releaseTasksLock(dir);
  const res = await reader.done;
  assert.equal(res.code, 0, res.err);
  assert.deepEqual(JSON.parse(res.out).blockedBy, ['T9001']);
});

test('restore waits for a writer', async () => {
  const dir = splitHome();
  const made = JSON.parse((await ch(dir, 'backup', '--json').done).out);
  const slow = slowWriter(dir, 'Edited, then restored over');
  await slow.loaded;
  const restore = ch(dir, 'restore', made.name);
  await sleep(1500);
  assert.equal(restore.p.exitCode, null, 'restore waits');
  assert.equal((await slow.finish()).code, 0);
  assert.equal((await restore.done).code, 0, restore.err);
  assert.equal(titles(dir).includes('Edited, then restored over'), false);
});

test('lint --fix waits for a writer instead of saving over it', async () => {
  const dir = splitHome();
  const slow = slowWriter(dir, 'Edited before lint');
  await slow.loaded;
  const lint = ch(dir, 'lint', '--fix');
  await sleep(1500);
  assert.equal(lint.p.exitCode, null, 'lint --fix waits');
  await slow.finish();
  assert.equal((await lint.done).code, 0, lint.err);
  assert.ok(titles(dir).includes('Edited before lint'));
});

test('many sessions adding, editing and reading at once: every write is there afterwards', async () => {
  const dir = splitHome();
  const ids = readTasksDoc(dir).sections.flatMap((s) => s.tasks).slice(0, 4).map((t) => t.id);
  const jobs = [];
  for (let i = 0; i < 8; i++) {
    jobs.push(add(dir, `Side by side ${i}`).done);
    jobs.push(ch(dir, 'update', ids[i % ids.length], '--decision', `decision ${i}`).done);
    if (i % 2) jobs.push(ch(dir, 'list').done);
  }
  for (const r of await Promise.all(jobs)) assert.equal(r.code, 0, r.err);
  const tasks = readTasksDoc(dir).sections.flatMap((s) => s.tasks);
  const text = JSON.stringify(tasks);
  for (let i = 0; i < 8; i++) {
    assert.ok(tasks.some((t) => t.title === `Side by side ${i}`), `ticket ${i}`);
    assert.ok(text.includes(`"decision ${i}"`), `decision ${i}`);
  }
  assert.equal(new Set(tasks.map((t) => t.id)).size, tasks.length);
});
