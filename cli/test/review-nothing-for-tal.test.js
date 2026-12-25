/**
 * cli/test/review-nothing-for-tal.test.js
 * PRO205: a ticket or epic with 0 checks and no open ask never sits in Ready for review: every path into review
 * sends it to Done (its left and unverified lines stay on it). Kind: check-tal-should-not-get. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { epicNeedsTal, nothingForTal, rollUpAfterClose } from '../../shared/review.js';

const CH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const PLAIN = '## In plain words\n**What you\'ll notice:** x\n**Why it matters:** y\n**How to check it:** open it\n\n## Technical detail (for Claude)\nz';
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], description: PLAIN, project: 'productivity', created: '2026-01-01', updated: '2026-01-01', ...extra });
const mk = (bySection) => ({ version: 1, meta: { dailyPlan: { date: '2026-01-01', taskIds: [], carriedIds: [] } }, sections: ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({ id, name: id, tasks: bySection[id] || [] })) });
const ASK = { n: 1, at: '2026-12-16T00:00:00Z', text: 'Pick A or B?', state: 'open' };

function run(doc, ...args) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-nft-'));
  fs.writeFileSync(path.join(h, 'tasks.json'), JSON.stringify(doc));
  const r = spawnSync(process.execPath, [CH, ...args], { env: { ...process.env, CH_HOME: h }, encoding: 'utf8' });
  const out = JSON.parse(fs.readFileSync(path.join(h, 'tasks.json'), 'utf8'));
  return { r, out, where: (id) => out.sections.find(s => s.tasks.some(t => t.id === id))?.id };
}

test('PRO205: left and plain unverified lines do not need Tal; a check, an open ask or a needs-tal line does', () => {
  const lines = { result: { shipped: ['x'], left: ['later'], unverified: ['tried: hardware: not here'] } };
  assert.equal(epicNeedsTal(task('E', lines)), false);
  assert.equal(epicNeedsTal(task('E', { checks: [{ text: 'look', checked: false }] })), true);
  assert.equal(epicNeedsTal(task('E', { asks: [ASK] })), true);
  assert.equal(epicNeedsTal(task('E', { result: { shipped: ['x'], unverified: ['needs-tal: taste: the glow | video=a.mp4'] } })), true);
  assert.equal(nothingForTal(task('T')), true);
  assert.equal(nothingForTal(task('T', { asks: [{ ...ASK, state: 'answered' }] })), true);
  assert.equal(nothingForTal(task('T', { asks: [ASK] })), false);
});

test('PRO205: an epic whose last child closes with only left lines goes to Done, not review', () => {
  const doc = mk({ 'in-progress': [task('E', { type: 'epic', result: { shipped: ['x'], left: ['later'] } })], done: [task('C', { parentId: 'E' })] });
  assert.deepEqual(rollUpAfterClose(doc, 'E').map(m => m.to), ['done']);
});

test('PRO205: ch tasks review --no-checks on a standalone ticket goes to Done and keeps its left line', () => {
  const { r, out, where } = run(mk({ 'in-progress': [task('T1')] }), 'tasks', 'review', 'T1', '--shipped', 'x', '--left', 'a leftover', '--no-checks', 'docs only');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(where('T1'), 'done');
  assert.deepEqual(out.sections.find(s => s.id === 'done').tasks[0].result.left, ['a leftover']);
});

test('PRO205: ch tasks move <id> review with nothing to check goes to Done; with a check or an open ask it stays in review', () => {
  const doc = mk({ 'in-progress': [task('T1'), task('T2', { checks: [{ text: 'look at it', checked: false }] }), task('T3', { asks: [ASK] })] });
  for (const [id, want] of [['T1', 'done'], ['T2', 'review'], ['T3', 'review']]) {
    const { r, where } = run(doc, 'tasks', 'move', id, 'review');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(where(id), want, id);
  }
});

test('PRO205 guard: no path into review leaves an item with 0 checks and no open ask', () => {
  const stuck = (out) => out.sections.find(s => s.id === 'review').tasks.filter(t => !(t.checks || []).length && !(t.asks || []).some(a => a.state === 'open') && !(t.result?.unverified || []).some(l => /^needs-tal:/.test(l)));
  const paths = [
    run(mk({ 'in-progress': [task('T1')] }), 'tasks', 'move', 'T1', 'review'),
    run(mk({ 'in-progress': [task('T1')] }), 'tasks', 'review', 'T1', '--shipped', 'x', '--no-checks', 'docs'),
    run(mk({ 'in-progress': [task('E', { type: 'epic', result: { shipped: ['x'], left: ['l'] } }), task('C', { parentId: 'E' })] }), 'tasks', 'move', 'C', 'done'),
    run(mk({ 'in-progress': [task('E', { type: 'epic' }), task('C', { parentId: 'E' })] }), 'tasks', 'review', 'C', '--shipped', 'x', '--left', 'y', '--no-checks', 'docs'),
  ];
  for (const p of paths) assert.deepEqual(stuck(p.out).map(t => t.id), [], p.r.stderr);
});

test('PRO216: a left line that waits on Tal is refused unless a question carries it', () => {
  const review = (left, ...extra) => run(mk({ 'in-progress': [task('T1')], todo: [task('T9', { asks: [ASK] })] }),
    'tasks', 'review', 'T1', '--shipped', 'x', '--left', left, '--no-checks', 'docs only', ...extra);
  for (const line of ['Tal runs the installer', "Menu order needs Tal's call", 'Two conflicts, waiting on Tal', 'Refusals say nothing (needs a small design call)']) {
    const { r, where } = review(line);
    assert.notEqual(r.status, 0, line);
    assert.match(r.stderr, /no question carries them/);
    assert.equal(where('T1'), 'in-progress');
  }
  assert.equal(review('Tal runs the installer (asked on T9)').r.status, 0);
  assert.equal(review('Tal runs the installer', '--force', 'told Tal in chat').r.status, 0);
  assert.equal(review('Reaches customers at the next deploy').r.status, 0);
});
