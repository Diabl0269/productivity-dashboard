/**
 * cli/test/tasks.test.js
 * Tests for cli/lib/tasks-store.js functions, using synthetic fixtures.
 *
 * Pure function tests (nextId, findTask, etc.) work directly on parsed fixture JSON,
 * bypassing load() which caches _cachedRoot and is not safe to call multiple times
 * with different CH_HOME values in the same process.
 *
 * Mutation tests invoke the CLI via child_process (the `ch` script) with CH_HOME set.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SAMPLE = path.join(__dirname, 'fixtures/tasks.sample.json');
const FIXTURE_DUPE = path.join(__dirname, 'fixtures/tasks.dupe.json');
const REPO_ROOT = path.resolve(__dirname, '../..');
const CH_SCRIPT = path.join(REPO_ROOT, 'ch');

// Import pure store functions directly (no load() — that goes through io.js with cache)
import {
  nextId,
  findTask,
  findAll,
  sectionById,
  flatTasks,
  todayStr,
} from '../lib/tasks-store.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function loadFixture(fixturePath) {
  return JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
}

function makeTmpDir(srcFixture) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-task-test-'));
  fs.copyFileSync(srcFixture, path.join(tmpDir, 'tasks.json'));
  return tmpDir;
}

function readTasks(tmpDir) {
  return JSON.parse(fs.readFileSync(path.join(tmpDir, 'tasks.json'), 'utf8'));
}

/**
 * Run the ch script with CH_HOME=tmpDir.
 */
function runCli(args, tmpDir) {
  const result = spawnSync(process.execPath, [CH_SCRIPT, ...args], {
    env: { ...process.env, CH_HOME: tmpDir },
    encoding: 'utf8',
  });
  return {
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    status: result.status ?? (result.error ? 2 : 0),
  };
}

// ---------------------------------------------------------------------------
// Pure function tests
// ---------------------------------------------------------------------------

test('todayStr returns YYYY-MM-DD format', () => {
  const s = todayStr();
  assert.match(s, /^\d{4}-\d{2}-\d{2}$/);
});

test('nextId: sample doc with T1..T6 returns T7', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  assert.equal(nextId(doc), 'T7');
});

test('nextId: empty sections returns T1', () => {
  const doc = { version: 1, sections: [{ id: 'todo', name: 'Todo', tasks: [] }] };
  assert.equal(nextId(doc), 'T1');
});

test('nextId: handles gaps — returns max+1', () => {
  const doc = {
    version: 1,
    sections: [
      { id: 'todo', name: 'Todo', tasks: [
        { id: 'T1', title: 'a', checked: false, priority: 'low', created: '2026-01-01', updated: null, subtasks: [] },
        { id: 'T10', title: 'b', checked: false, priority: 'low', created: '2026-01-01', updated: null, subtasks: [] },
      ]},
    ],
  };
  assert.equal(nextId(doc), 'T11');
});

test('nextId with duplicate ids: uses max numeric id across all copies', () => {
  // dupe fixture has T1, T5, T5 -> max is 5 -> nextId = T6
  const doc = loadFixture(FIXTURE_DUPE);
  assert.equal(nextId(doc), 'T6');
});

test('findTask: finds task in correct section', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  const result = findTask(doc, 'T3');
  assert.ok(result, 'T3 should be found');
  assert.equal(result.task.id, 'T3');
  assert.equal(result.section.id, 'in-progress');
});

test('findTask: returns null for unknown id', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  assert.equal(findTask(doc, 'T999'), null);
});

test('findAll: returns all matches for duplicate id', () => {
  const doc = loadFixture(FIXTURE_DUPE);
  const matches = findAll(doc, 'T5');
  assert.equal(matches.length, 2, `expected 2 matches for T5, got ${matches.length}`);
  assert.ok(matches.every(m => m.task.id === 'T5'));
});

test('findAll: single match for non-duplicate id', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  const matches = findAll(doc, 'T1');
  assert.equal(matches.length, 1);
});

test('sectionById: returns correct section', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  const sec = sectionById(doc, 'done');
  assert.ok(sec);
  assert.equal(sec.id, 'done');
});

test('sectionById: returns undefined for unknown id', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  assert.equal(sectionById(doc, 'nonexistent'), undefined);
});

test('flatTasks: returns all tasks across sections (6 in sample)', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  const tasks = flatTasks(doc);
  assert.equal(tasks.length, 6);
  for (const t of tasks) {
    assert.ok(typeof t.section === 'string', `task ${t.id} missing .section`);
  }
});

test('flatTasks active=true excludes done/archive and fully-checked tasks', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  const tasks = flatTasks(doc, { active: true });
  const ids = tasks.map(t => t.id);
  assert.ok(!ids.includes('T5'), 'T5 (done, checked) should be excluded');
  assert.ok(!ids.includes('T6'), 'T6 (done, checked) should be excluded');
  assert.ok(ids.includes('T1'), 'T1 should be included');
  assert.ok(ids.includes('T3'), 'T3 should be included');
});

test('flatTasks preserves section order then task order', () => {
  const doc = loadFixture(FIXTURE_SAMPLE);
  const tasks = flatTasks(doc);
  const ids = tasks.map(t => t.id);
  const todoIdx = ids.indexOf('T1');
  const inProgIdx = ids.indexOf('T3');
  const doneIdx = ids.indexOf('T5');
  assert.ok(todoIdx < inProgIdx, 'todo before in-progress');
  assert.ok(inProgIdx < doneIdx, 'in-progress before done');
});

// ---------------------------------------------------------------------------
// Mutation tests via CLI child_process (ch script)
// ---------------------------------------------------------------------------

test('tasks add: assigns unique id and sets created date', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'add', '--no-check-line', 'test fixture', '--no-project', 'New synthetic task', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.id, 'T7', `expected T7, got ${out.id}`);
    assert.equal(out.section, 'todo');

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T7');
    assert.ok(task, 'T7 should exist in tasks.json');
    assert.match(task.created, /^\d{4}-\d{2}-\d{2}$/, 'created should be a date');
    assert.equal(task.title, 'New synthetic task');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks move: preserves description, subtasks, priority and sets updated', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // Add a task with a description (--note is a legacy alias)
    const addResult = runCli(['tasks', 'add', '--no-check-line', 'test fixture', '--no-project', 'Task to move', '--section', 'todo', '--note', 'original note', '--json'], tmpDir);
    assert.equal(addResult.status, 0, `add failed: ${addResult.stderr}`);
    const addOut = JSON.parse(addResult.stdout.trim());
    const addedId = addOut.id;

    // Add a subtask to it
    const subtaskResult = runCli(['tasks', 'update', addedId, '--add-subtask', 'subtask one'], tmpDir);
    assert.equal(subtaskResult.status, 0, `add-subtask failed: ${subtaskResult.stderr}`);

    // Move to in-progress
    const moveResult = runCli(['tasks', 'move', addedId, 'in-progress', '--json'], tmpDir);
    assert.equal(moveResult.status, 0, `move failed: ${moveResult.stderr}`);

    const doc = readTasks(tmpDir);
    const inProg = doc.sections.find(s => s.id === 'in-progress');
    const moved = inProg.tasks.find(t => t.id === addedId);

    assert.ok(moved, `${addedId} should be in in-progress after move`);
    assert.equal(moved.description, 'original note', 'description preserved');
    assert.equal(moved.subtasks.length, 1, 'subtasks preserved');
    assert.equal(moved.subtasks[0].text, 'subtask one');
    assert.match(moved.updated, /^\d{4}-\d{2}-\d{2}$/, 'updated should be set after move');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks done: sets checked=true and moves to done section', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'done', 'T1', '--force', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.checked, true);
    assert.equal(out.section, 'done');

    const doc = readTasks(tmpDir);
    const done = doc.sections.find(s => s.id === 'done');
    const task = done.tasks.find(t => t.id === 'T1');
    assert.ok(task, 'T1 should be in done section');
    assert.equal(task.checked, true);

    const todo = doc.sections.find(s => s.id === 'todo');
    assert.ok(!todo.tasks.find(t => t.id === 'T1'), 'T1 should not be in todo anymore');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --add-subtask: appends subtask', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T2 has no subtasks in fixture
    const result = runCli(['tasks', 'update', 'T2', '--add-subtask', 'Write the stub'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T2');
    assert.equal(task.subtasks.length, 1);
    assert.equal(task.subtasks[0].text, 'Write the stub');
    assert.equal(task.subtasks[0].checked, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --add-subtask: repeatable, appends multiple subtasks in order', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(
      ['tasks', 'update', 'T2', '--add-subtask', 'Write the stub', '--add-subtask', 'Wire it up'],
      tmpDir
    );
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T2');
    assert.equal(task.subtasks.length, 2);
    assert.equal(task.subtasks[0].text, 'Write the stub');
    assert.equal(task.subtasks[1].text, 'Wire it up');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --remove-subtask: removes the given 1-based subtask', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T1 subtasks[0] = 'Create directory structure', subtasks[1] = 'Add package.json'
    const result = runCli(['tasks', 'update', 'T1', '--remove-subtask', '1'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T1');
    assert.equal(task.subtasks.length, 1);
    assert.equal(task.subtasks[0].text, 'Add package.json');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --remove-subtask: rejects out-of-range index', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'update', 'T1', '--remove-subtask', '99'], tmpDir);
    assert.notEqual(result.status, 0, 'should fail on out-of-range index');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --clear-subtasks: removes all subtasks', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'update', 'T1', '--clear-subtasks', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T1');
    assert.deepEqual(task.subtasks, [], 'subtasks should be an empty array');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --check-subtask: marks subtask checked', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T1 subtasks[1] = 'Add package.json' (checked: false)
    const result = runCli(['tasks', 'update', 'T1', '--check-subtask', '2'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T1');
    assert.equal(task.subtasks[1].checked, true, 'second subtask should be checked');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --edit-subtask: rewrites subtask text, preserves checked state', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T1 subtasks[1] = 'Add package.json' (checked: false) — check it, then rewrite the text
    const checked = runCli(['tasks', 'update', 'T1', '--check-subtask', '2'], tmpDir);
    assert.equal(checked.status, 0, `stderr: ${checked.stderr}`);

    const result = runCli(
      ['tasks', 'update', 'T1', '--edit-subtask', '2', '--subtask-text', 'Add package.json — done 2026-08-06'],
      tmpDir
    );
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === 'T1');
    assert.equal(task.subtasks[1].text, 'Add package.json — done 2026-08-06');
    assert.equal(task.subtasks[1].checked, true, 'checked state should survive a text edit');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --edit-subtask: rejects out-of-range index', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'update', 'T1', '--edit-subtask', '99', '--subtask-text', 'nope'], tmpDir);
    assert.notEqual(result.status, 0, 'should fail on out-of-range index');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --edit-subtask: requires --subtask-text', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'update', 'T1', '--edit-subtask', '1'], tmpDir);
    assert.notEqual(result.status, 0, 'should fail without --subtask-text');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update --subtask-text: requires --edit-subtask', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'update', 'T1', '--subtask-text', 'orphan'], tmpDir);
    assert.notEqual(result.status, 0, 'should fail without --edit-subtask');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks export: produces markdown containing task title', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'export'], tmpDir);
    assert.equal(result.status, 0, `export failed: ${result.stderr}`);
    assert.ok(
      result.stdout.includes('Set up project scaffolding'),
      `expected T1 title in output:\n${result.stdout}`,
    );
    // Check that there's at least one section header in the output
    assert.ok(result.stdout.includes('##'), 'expected section header in markdown output');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks lint --json: flags dupe fixture as invalid with exit code 2', () => {
  const tmpDir = makeTmpDir(FIXTURE_DUPE);
  try {
    const result = runCli(['tasks', 'lint', '--json'], tmpDir);
    assert.equal(result.status, 2, `expected exit 2, got ${result.status}; stdout: ${result.stdout}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.valid, false);
    assert.ok(
      out.duplicateIds.includes('T5'),
      `expected T5 in duplicateIds: ${JSON.stringify(out.duplicateIds)}`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks lint --json: sample fixture is valid', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'lint', '--json'], tmpDir);
    assert.equal(result.status, 0, `lint failed on sample: stdout=${result.stdout} stderr=${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.valid, true);
    assert.equal(out.duplicateIds.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update: dueDate, blocked, labels, links, blockedBy round-trip', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    let result = runCli([
      'tasks', 'update', 'T2',
      '--due', '2026-08-30',
      '--blocked',
      '--waiting-on', 'reviewer',
      '--add-label', 'ops',
      '--add-label', 'urgent',
      '--add-link', 'https://example.com/doc',
      '--link-label', 'Doc',
      '--add-blocked-by', 'T1',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.dueDate, '2026-08-30');
    assert.equal(out.blocked, true);
    assert.equal(out.waitingOn, 'reviewer');
    assert.deepEqual(out.labels, ['ops', 'urgent']);
    assert.equal(out.links.length, 1);
    assert.equal(out.links[0].url, 'https://example.com/doc');
    assert.equal(out.links[0].label, 'Doc');
    assert.deepEqual(out.blockedBy, ['T1']);

    result = runCli(['tasks', 'update', 'T2', '--clear-due', '--unblocked', '--clear-waiting-on', '--clear-labels', '--clear-links', '--clear-blocked-by', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const cleared = JSON.parse(result.stdout.trim());
    assert.equal(cleared.dueDate, undefined);
    assert.equal(cleared.blocked, undefined);
    assert.equal(cleared.waitingOn, undefined);
    assert.equal(cleared.labels, undefined);
    assert.equal(cleared.links, undefined);
    assert.equal(cleared.blockedBy, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks add: accepts due, blocked, label, link, blocked-by', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli([
      'tasks', 'add', '--no-check-line', 'test fixture', '--no-project', 'New with meta',
      '--due', '2026-09-01',
      '--blocked',
      '--waiting-on', 'vendor',
      '--label', 'ops',
      '--link', 'https://example.com',
      '--blocked-by', 'T1',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    const doc = readTasks(tmpDir);
    const todo = doc.sections.find(s => s.id === 'todo');
    const task = todo.tasks.find(t => t.id === out.id);
    assert.equal(task.dueDate, '2026-09-01');
    assert.equal(task.blocked, true);
    assert.equal(task.waitingOn, 'vendor');
    assert.deepEqual(task.labels, ['ops']);
    assert.equal(task.links[0].url, 'https://example.com');
    assert.deepEqual(task.blockedBy, ['T1']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update: assignee and estimate (time, not SP)', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    let result = runCli([
      'tasks', 'update', 'T2',
      '--assignee', 'alex',
      '--estimate', '2h',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.assignee, 'alex');
    assert.equal(out.estimateMinutes, 120);
    assert.ok(Array.isArray(out.history) && out.history.some(h => h.event === 'estimate'));

    result = runCli(['tasks', 'update', 'T2', '--clear-assignee', '--clear-estimate', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const cleared = JSON.parse(result.stdout.trim());
    assert.equal(cleared.assignee, undefined);
    assert.equal(cleared.estimateMinutes, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks move: appends history entry', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'move', 'T1', 'in-progress', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const doc = readTasks(tmpDir);
    const sec = doc.sections.find(s => s.id === 'in-progress');
    const task = sec.tasks.find(t => t.id === 'T1');
    assert.ok(task.history?.some(h => h.event === 'moved' && h.to === 'in-progress'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks set-priority: appends history entry', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'set-priority', 'T2', 'high', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const doc = readTasks(tmpDir);
    const task = doc.sections.flatMap(s => s.tasks).find(t => t.id === 'T2');
    assert.equal(task.priority, 'high');
    assert.ok(task.history?.some(h => h.event === 'priority' && h.to === 'high'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks add: accepts estimate and assignee', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli([
      'tasks', 'add', '--no-check-line', 'test fixture', '--no-project', 'Timed work',
      '--estimate', '1d',
      '--assignee', 'jordan',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    const doc = readTasks(tmpDir);
    const task = doc.sections.flatMap(s => s.tasks).find(t => t.id === out.id);
    assert.equal(task.estimateMinutes, 480);
    assert.equal(task.assignee, 'jordan');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update: invalid estimate rejected', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'update', 'T2', '--estimate', '3sp', '--json'], tmpDir);
    assert.notEqual(result.status, 0);
    assert.ok(/estimate/i.test(result.stderr) || /estimate/i.test(result.stdout));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks dump: includes dueDate assignee estimateMinutes labels links blockedBy', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    let result = runCli([
      'tasks', 'update', 'T2',
      '--due', '2026-10-01',
      '--assignee', 'alex',
      '--estimate', '30m',
      '--add-label', 'ops',
      '--add-link', 'https://example.com/x',
      '--add-blocked-by', 'T1',
      '--blocked',
      '--waiting-on', 'deps',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    result = runCli(['tasks', 'dump', '--active'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const rows = JSON.parse(result.stdout.trim());
    const row = rows.find(r => r.id === 'T2');
    assert.ok(row, 'T2 missing from dump');
    assert.equal(row.dueDate, '2026-10-01');
    assert.equal(row.assignee, 'alex');
    assert.equal(row.estimateMinutes, 30);
    assert.equal(row.estimate, '30m');
    assert.deepEqual(row.labels, ['ops']);
    assert.equal(row.links[0].url, 'https://example.com/x');
    assert.deepEqual(row.blockedBy, ['T1']);
    assert.equal(row.blocked, true);
    assert.equal(row.waitingOn, 'deps');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks capture: adds to inbox', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'capture', '--no-project', 'Quick idea', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.section, 'inbox');
    const doc = readTasks(tmpDir);
    const inbox = doc.sections.find(s => s.id === 'inbox');
    assert.ok(inbox, 'inbox section should exist');
    assert.ok(inbox.tasks.find(t => t.id === out.id));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update: issue project energy snooze decision', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const doc = readTasks(tmpDir);
    doc.meta = doc.meta || {};
    doc.meta.projects = [{ id: 'cli', name: 'CLI Tools', prefix: 'CLI' }];
    fs.writeFileSync(path.join(tmpDir, 'tasks.json'), JSON.stringify(doc, null, 2) + '\n');

    let result = runCli([
      'tasks', 'update', 'T2',
      '--issue', 'https://github.com/org/repo/issues/9',
      '--energy', 'deep',
      '--snooze', '2026-12-01',
      '--decision', 'Ship without feature X',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.issueUrl, 'https://github.com/org/repo/issues/9');
    assert.equal(out.energy, 'deep');
    assert.equal(out.snoozeUntil, '2026-12-01');
    assert.equal(out.decisions[0].text, 'Ship without feature X');

    result = runCli(['tasks', 'update', 'T2', '--project', 'cli', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const migrated = JSON.parse(result.stdout.trim());
    assert.equal(migrated.id, 'CLI1');
    assert.equal(migrated.project, 'cli');

    result = runCli([
      'tasks', 'update', migrated.id,
      '--clear-issue', '--clear-project', '--clear-energy', '--clear-snooze',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const cleared = JSON.parse(result.stdout.trim());
    assert.equal(cleared.issueUrl, undefined);
    assert.equal(cleared.project, undefined);
    assert.equal(cleared.energy, undefined);
    assert.equal(cleared.snoozeUntil, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update: remove notes, decisions, and time entries', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    let result = runCli([
      'tasks', 'update', 'T2',
      '--add-note', 'First note',
      '--decision', 'Use option A',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    let out = JSON.parse(result.stdout.trim());
    assert.equal(out.notes.length, 1);

    result = runCli([
      'tasks', 'update', 'T2',
      '--add-note', 'Second note',
      '--decision', 'Use option B',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    out = JSON.parse(result.stdout.trim());
    assert.equal(out.notes.length, 2);
    assert.equal(out.decisions.length, 2);

    result = runCli(['tasks', 'update', 'T2', '--remove-note', '1', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    out = JSON.parse(result.stdout.trim());
    assert.equal(out.notes.length, 1);
    assert.equal(out.notes[0].text, 'Second note');

    result = runCli(['tasks', 'update', 'T2', '--remove-decision', '2', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    out = JSON.parse(result.stdout.trim());
    assert.equal(out.decisions.length, 1);
    assert.equal(out.decisions[0].text, 'Use option A');

    const doc = readTasks(tmpDir);
    const task = doc.sections.flatMap(s => s.tasks).find(t => t.id === 'T2');
    task.timeEntries = [
      { at: '2026-01-01T12:00:00.000Z', minutes: 30 },
      { at: '2026-01-02T12:00:00.000Z', minutes: 15 },
    ];
    task.loggedMinutes = 45;
    fs.writeFileSync(path.join(tmpDir, 'tasks.json'), JSON.stringify(doc, null, 2) + '\n');

    result = runCli(['tasks', 'update', 'T2', '--remove-time-entry', '1', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    out = JSON.parse(result.stdout.trim());
    assert.equal(out.timeEntries.length, 1);
    assert.equal(out.timeEntries[0].minutes, 15);
    assert.equal(out.loggedMinutes, 15);

    result = runCli([
      'tasks', 'update', 'T2',
      '--clear-notes', '--clear-decisions', '--clear-time-entries',
      '--json',
    ], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    out = JSON.parse(result.stdout.trim());
    assert.equal(out.notes, undefined);
    assert.equal(out.decisions, undefined);
    assert.equal(out.timeEntries, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks plan: pin and show', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    let result = runCli(['tasks', 'plan', '--pin', 'T1', '--pin', 'T2', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.ok(out.taskIds.includes('T1'));
    assert.ok(out.taskIds.includes('T2'));

    result = runCli(['tasks', 'plan', '--unpin', 'T1', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const unpinned = JSON.parse(result.stdout.trim());
    assert.ok(!unpinned.taskIds.includes('T1'));
    assert.ok(unpinned.taskIds.includes('T2'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks plan: pin after a date rollover is not marked carried', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const doc = readTasks(tmpDir);
    doc.meta = { ...(doc.meta || {}), dailyPlan: { date: '2000-01-01', taskIds: ['T1'], carriedIds: [] } };
    fs.writeFileSync(path.join(tmpDir, 'tasks.json'), JSON.stringify(doc, null, 2));

    const result = runCli(['tasks', 'plan', '--pin', 'T2', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.deepEqual(out.taskIds, ['T1', 'T2']);
    assert.deepEqual(out.carriedIds, ['T1']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks lint --fix: adds inbox and meta', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const result = runCli(['tasks', 'lint', '--fix', '--json'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const out = JSON.parse(result.stdout.trim());
    assert.equal(out.valid, true);
    const doc = readTasks(tmpDir);
    assert.ok(doc.sections.find(s => s.id === 'inbox'));
    assert.ok(doc.meta);
    assert.equal(typeof doc.meta.weeklyCapacityMinutes, 'number');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks get: shows blocker status inline', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T1 is done, T2 is blocked by T1
    runCli(['tasks', 'update', 'T1', '--check'], tmpDir);
    let result = runCli(['tasks', 'update', 'T2', '--add-blocked-by', 'T1'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    result = runCli(['tasks', 'get', 'T2'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const output = result.stdout;
    // Should show "T1 [done]" and the "unblocked" flag
    assert.ok(output.includes('blocked by: T1 [done]'), `output missing blocker status: ${output}`);
    assert.ok(output.includes('unblocked'), `output missing unblocked flag: ${output}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks get: shows blocker status for uncompleted blockers', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T1 is todo, T2 is blocked by T1
    let result = runCli(['tasks', 'update', 'T2', '--add-blocked-by', 'T1'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    result = runCli(['tasks', 'get', 'T2'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const output = result.stdout;
    // Should show "T1 [todo]" but NOT the "unblocked" flag
    assert.ok(output.includes('blocked by: T1 [todo]'), `output missing blocker status: ${output}`);
    assert.ok(!output.includes('unblocked'), `output should not have unblocked flag: ${output}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks get: shows blocks (reverse dependencies)', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T1 blocks T2 (via T2's blockedBy: [T1])
    let result = runCli(['tasks', 'update', 'T2', '--add-blocked-by', 'T1'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    result = runCli(['tasks', 'get', 'T1'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const output = result.stdout;
    // T1 should show it blocks T2
    assert.ok(output.includes('blocks: T2'), `output missing blocks line: ${output}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks get: shows multiple blockers with status', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    // T3 is blocked by T1 and T2
    runCli(['tasks', 'update', 'T1', '--check'], tmpDir);
    // T2 is still todo
    let result = runCli(['tasks', 'update', 'T3', '--add-blocked-by', 'T1', '--add-blocked-by', 'T2'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);

    result = runCli(['tasks', 'get', 'T3'], tmpDir);
    assert.equal(result.status, 0, `stderr: ${result.stderr}`);
    const output = result.stdout;
    // Should show both blockers with their status, no unblocked flag
    assert.ok(output.includes('T1 [done]'), `output missing T1 status: ${output}`);
    assert.ok(output.includes('T2 [todo]'), `output missing T2 status: ${output}`);
    assert.ok(!output.includes('unblocked'), `should not be unblocked when not all blockers done: ${output}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// lane field (run plan)
// ---------------------------------------------------------------------------

test('lane: add/update/clear via CLI, shown by get, bad slug rejected', () => {
  const tmp = makeTmpDir(FIXTURE_SAMPLE);
  const add = runCli(['tasks', 'add', '--no-check-line', 'test fixture', '--no-project', 'Laned task', '--type', 'task', '--lane', 'frontend-1', '--json'], tmp);
  assert.equal(add.status, 0, add.stderr);
  const id = JSON.parse(add.stdout).id;
  const find = () => readTasks(tmp).sections.flatMap(s => s.tasks).find(t => t.id === id);
  assert.equal(find().lane, 'frontend-1');
  assert.match(runCli(['tasks', 'get', id], tmp).stdout, /lane: frontend-1/);

  assert.equal(runCli(['tasks', 'update', id, '--lane', 'backend'], tmp).status, 0);
  assert.equal(find().lane, 'backend');

  const bad = runCli(['tasks', 'update', id, '--lane', 'Bad Lane'], tmp);
  assert.notEqual(bad.status, 0);
  assert.equal(find().lane, 'backend');
  assert.notEqual(runCli(['tasks', 'add', '--no-check-line', 'test fixture', '--no-project', 'x', '--lane', 'UP'], tmp).status, 0);

  assert.equal(runCli(['tasks', 'update', id, '--clear-lane'], tmp).status, 0);
  assert.equal('lane' in find(), false);
});

// ---------------------------------------------------------------------------
// checks: per-ticket tick-list, separate from subtasks (PRO4)
// ---------------------------------------------------------------------------

test('tasks update checks: add/check/uncheck/remove/clear, get output and --json', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    const t2 = () => readTasks(tmpDir).sections.flatMap(s => s.tasks).find(t => t.id === 'T2');
    const r = runCli(['tasks', 'update', 'T2', '--add-check', 'first panel?', '--add-check', 'second panel?'], tmpDir);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(t2().checks.length, 2);
    assert.equal(t2().checks[0].text, 'first panel?');
    assert.equal(t2().checks[0].checked, false);
    assert.ok(!isNaN(Date.parse(t2().checks[0].addedAt)), 'addedAt is an ISO date');

    assert.equal(runCli(['tasks', 'update', 'T2', '--check-check', '1'], tmpDir).status, 0);
    assert.equal(t2().checks[0].checked, true);
    assert.equal(t2().checks[0].addedAt.length > 10, true, 'addedAt kept');

    const get = runCli(['tasks', 'get', 'T2'], tmpDir);
    assert.match(get.stdout, /Checks \(1\/2\)/);
    assert.match(get.stdout, /\[x\] first panel\?/);
    assert.match(get.stdout, /\[ \] second panel\?/);
    const json = JSON.parse(runCli(['tasks', 'get', 'T2', '--json'], tmpDir).stdout);
    assert.equal(json.checks.length, 2);

    assert.equal(runCli(['tasks', 'update', 'T2', '--uncheck-check', '1'], tmpDir).status, 0);
    assert.equal(t2().checks[0].checked, false);

    assert.equal(runCli(['tasks', 'update', 'T2', '--remove-check', '1'], tmpDir).status, 0);
    assert.deepEqual(t2().checks.map(c => c.text), ['second panel?']);

    assert.equal(runCli(['tasks', 'update', 'T2', '--clear-checks'], tmpDir).status, 0);
    assert.deepEqual(t2().checks, []);
    assert.equal(runCli(['tasks', 'lint'], tmpDir).status, 0, 'lint accepts checks');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks update checks: out-of-range indices die', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    for (const flag of ['--check-check', '--uncheck-check', '--remove-check']) {
      const r = runCli(['tasks', 'update', 'T2', flag, '5'], tmpDir);
      assert.notEqual(r.status, 0, `${flag} should fail`);
      assert.match(r.stderr, new RegExp(`${flag} N must be between 1 and 0`));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tasks done: unticked checks do not block marking a ticket done', () => {
  const tmpDir = makeTmpDir(FIXTURE_SAMPLE);
  try {
    assert.equal(runCli(['tasks', 'update', 'T2', '--add-check', 'panel still open?'], tmpDir).status, 0);
    const done = runCli(['tasks', 'done', 'T2'], tmpDir);
    assert.equal(done.status, 0, done.stderr);
    const t2 = readTasks(tmpDir).sections.flatMap(s => s.tasks).find(t => t.id === 'T2');
    assert.equal(t2.checked, true);
    assert.equal(t2.checks[0].checked, false, 'check stays unticked');
    assert.equal(t2.subtasks.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ch tasks stale: lists open tickets untouched for N days, oldest first, with epic', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-stale-'));
  const doc = {
    version: 1,
    sections: [
      { id: 'todo', name: 'Todo', tasks: [
        { id: 'T1', title: 'Epic', type: 'epic', checked: false, created: '2020-01-01', updated: null },
        { id: 'T2', title: 'Old child', checked: false, created: '2020-01-01', updated: '2020-02-01', parentId: 'T1' },
        { id: 'T3', title: 'Old but noted', checked: false, created: '2020-01-01', updated: null,
          notes: [{ at: new Date().toISOString(), text: 'fresh' }] },
        { id: 'T4', title: 'Older', checked: false, created: '2019-01-01', updated: null },
      ] },
      { id: 'done', name: 'Done', tasks: [
        { id: 'T5', title: 'Old but done', checked: true, created: '2019-01-01', updated: null },
      ] },
    ],
  };
  for (const sec of doc.sections) for (const t of sec.tasks) Object.assign(t, { priority: 'medium', subtasks: [] });
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  const r = spawnSync(process.execPath, [CH_SCRIPT, 'tasks', 'stale', '--days', '30', '--json'], {
    env: { ...process.env, CH_HOME: home }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.tasks.map(t => t.id), ['T4', 'T1', 'T2']);
  assert.equal(out.tasks.find(t => t.id === 'T2').epic, 'T1');
  assert.equal(out.tasks.find(t => t.id === 'T2').lastTouched, '2020-02-01');

  const text = spawnSync(process.execPath, [CH_SCRIPT, 'tasks', 'stale'], {
    env: { ...process.env, CH_HOME: home }, encoding: 'utf8',
  });
  assert.match(text.stdout, /T2 \[todo\] \d+d epic T1 {2}Old child/);
  fs.rmSync(home, { recursive: true, force: true });
});
