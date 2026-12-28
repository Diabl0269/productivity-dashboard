/**
 * PRO252: closing or archiving a ticket that still has open tickets under it warns (they stay open where no one
 * looks), and never refuses. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const CH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const task = (id, extra = {}) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], project: 'productivity', created: '2026-01-01', updated: '2026-01-01', ...extra });

// The hierarchy of the MAR66 shape: a task with open subtasks.
const TYPES = [['epic', []], ['task', ['epic']], ['subtask', ['task']]].map(([id, parentTypes]) => ({ id, name: id, color: '#888888', parentTypes }));

function run(sectionOfParent, args, parent = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-pro252-'));
  const by = { todo: [task('T702', { type: 'subtask', parentId: 'T701' })] };
  (by[sectionOfParent] ||= []).push(task('T701', parent));
  const sections = ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({ id, name: id, tasks: by[id] || [] }));
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify({ version: 1, ticketTypes: TYPES, meta: { dailyPlan: { date: '2026-01-01', taskIds: [], carriedIds: [] } }, sections }));
  return spawnSync(process.execPath, [CH, 'tasks', ...args], { env: { ...process.env, CH_HOME: home }, encoding: 'utf8' });
}

const WARN = /warning: T701 still has 1 open ticket under it \(T702\)/;

test('PRO252: done, move to done, move to archive and archive-done warn about open tickets underneath', () => {
  const cases = [
    ['todo', ['done', 'T701']],
    ['todo', ['move', 'T701', 'done']],
    ['todo', ['move', 'T701', 'archive']],
    ['done', ['archive-done']],
  ];
  for (const [section, args] of cases) {
    const r = run(section, args, section === 'done' ? { checked: true } : {});
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, WARN, args.join(' '));
  }
});

test('PRO252: --json keeps stdout parseable with the warning on stderr', () => {
  const r = run('todo', ['done', 'T701', '--json']);
  assert.equal(JSON.parse(r.stdout).id, 'T701');
  assert.match(r.stderr, WARN);
});
