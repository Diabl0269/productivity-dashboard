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
import { waitsOnUser, unaskedLeftLines, waitingLines } from '../../shared/waits-on-user.js';

const CH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const PLAIN = '## In plain words\n**What you\'ll notice:** x\n**Why it matters:** y\n**How to check it:** open it\n\n## Technical detail (for Claude)\nz';
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], description: PLAIN, project: 'productivity', created: '2026-01-01', updated: '2026-01-01', ...extra });
const mk = (bySection) => ({ version: 1, meta: { dailyPlan: { date: '2026-01-01', taskIds: [], carriedIds: [] } }, sections: ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({ id, name: id, tasks: bySection[id] || [] })) });
const closed = (id, left, result = {}, extra = {}) => task(id, { result: { at: '2026-12-22T10:00:00Z', shipped: ['x'], left, ...result }, ...extra });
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

// ---- PRO241: the wider rule, one question per line, and the sweep over closed tickets ----

const GRAMMARS = [
  'Tal: from a checkout of main, run bash scripts/setup-oven.sh once',
  "Not applied, waiting on Tal: the patch and 3 conflicts in the evidence folder",
  "Menu order on the bread list needs Tal's call on where it shows",
  "Overlapping labels: needs Tal's call on a load-time migration",
  'Refusals say nothing (needs a small design call)',
  'E1: Tal: restart the timer',
  'Shipped behind a flag. Tal: switch it on',
];

test('PRO241: review refuses each left grammar with no question', () => {
  for (const line of GRAMMARS) {
    const { r, where } = run(mk({ 'in-progress': [task('T1')] }), 'tasks', 'review', 'T1', '--shipped', 'x', '--left', line, '--no-checks', 'docs');
    assert.notEqual(r.status, 0, line);
    assert.match(r.stderr, /no question carries them/, line);
    assert.equal(where('T1'), 'in-progress');
  }
  for (const line of ['The metal: brass is next', 'Ask Tal later, maybe', 'Reaches customers at the next deploy']) assert.equal(waitsOnUser(line), false, line);
});

test('PRO241: one question carries one line, its own twin first', () => {
  const lines = ['Tal runs the flour order', 'Tal runs the yeast order'];
  const open = [{ n: 1, at: '2026-12-20T00:00:00Z', text: 'Tal runs the yeast order', state: 'open' }];
  assert.deepEqual(unaskedLeftLines(lines, { id: 'T1', asks: open }), ['Tal runs the flour order']);
  assert.deepEqual(unaskedLeftLines(lines, { id: 'T1', asks: [...open, { text: 'Which flour?' }] }), []);
  const { r } = run(mk({ 'in-progress': [task('T1', { asks: open })] }), 'tasks', 'review', 'T1', '--shipped', 'x', '--left', lines[0], '--left', lines[1], '--no-checks', 'docs');
  assert.match(r.stderr, /flour order/);
  assert.doesNotMatch(r.stderr, /yeast order/);
});

const COMMAND = 'python3 scripts/hooks/install.py';
const NAMED = [
  'Tal runs python3 scripts/hooks/install.py to turn it on',
  'The hook works only after Tal runs: python3 ~/repos/bakery/scripts/hooks/install.py.',
  'Tal: run `python3 /srv/bakery/scripts/hooks/install.py` once',
];
const NOT_NAMED = ['Tal runs python3 scripts/ovens/install.py', 'Tal: review the diff of hooks/install.py', 'Tal runs python3 scripts/hooks/install.pyc'];

test('PRO241: a line naming a sync-check command is carried by its Home row, in the gate and the sweep', () => {
  assert.deepEqual(unaskedLeftLines(NAMED, { commands: [COMMAND] }), []);
  assert.deepEqual(unaskedLeftLines(NOT_NAMED, { commands: [COMMAND] }), NOT_NAMED);
  const doc = mk({ done: [closed('T1', [...NAMED, NOT_NAMED[0]])] });
  assert.deepEqual(waitingLines(doc, { commands: [COMMAND] }).map(w => w.n), [4]);
  // Through the CLI: the command comes from the configured home config, never from the code.
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-sync-'));
  const home = path.join(h, 'home.config.json');
  fs.writeFileSync(home, JSON.stringify({ version: 1, groups: [], alerts: [{ id: 'hooks', type: 'sync-check', label: 'Hooks', script: 'c.py', command: COMMAND }] }));
  fs.writeFileSync(path.join(h, 'config.json'), JSON.stringify({ home: { bakery: home } }));
  fs.writeFileSync(path.join(h, 'tasks.json'), JSON.stringify(mk({ 'in-progress': [task('T2')], done: [closed('T1', NAMED)] })));
  const ch = (...args) => spawnSync(process.execPath, [CH, ...args], { env: { ...process.env, CH_HOME: h }, encoding: 'utf8' });
  assert.doesNotMatch(ch('tasks', 'lint').stderr, /waits on Tal/);
  const r = ch('tasks', 'review', 'T2', '--shipped', 'x', '--left', NAMED[1], '--no-checks', 'docs');
  assert.equal(r.status, 0, r.stderr);
});

test('PRO241: a needs-tal part inside another Unverified line is refused and, when stored, flagged', () => {
  const line = 'tried: outside: rendered it; needs-tal: taste: is the crust right';
  const { r, where } = run(mk({ 'in-progress': [task('T1')] }), 'tasks', 'review', 'T1', '--shipped', 'x', '--unverified', line, '--no-checks', 'docs');
  assert.match(r.stderr, /Start its own --unverified line with needs-tal:/);
  assert.equal(where('T1'), 'in-progress');
  const doc = mk({ done: [closed('T1', [], { unverified: [line, 'needs-tal: hardware: held on the review card'] })] });
  assert.deepEqual(waitingLines(doc).map(w => [w.field, w.n]), [['unverified', 1]]);
});

test('PRO241: the sweep reads closed tickets from the cutoff, once per line, and skips rolled-up copies', () => {
  const doc = mk({
    done: [closed('C1', ['Tal runs the oven'], {}, { parentId: 'E1' }), closed('OLD', ['Tal runs the old oven'], { at: '2026-12-18T23:00:00Z' }, { updated: '2026-12-25' })],
    archive: [closed('E1', ['C1: Tal runs the oven', 'E1 own: Tal pastes the key', 'GONE1: Tal runs the till'], {}, { type: 'epic' })],
    'in-progress': [closed('T9', ['Tal runs the mixer'])],
  });
  const got = waitingLines(doc).map(w => `${w.id} ${w.n}`).sort();
  assert.deepEqual(got, ['C1 1', 'E1 2', 'E1 3']);
  assert.deepEqual(waitingLines(doc).map(w => `${w.id} ${w.n}`).sort(), got);
});

test('PRO241: answered, dismissed, filed and resolved lines stay quiet', () => {
  const ask = (state, extra = {}) => ({ n: 1, at: '2026-12-20T00:00:00Z', text: 'Pick a date?', state, ...extra });
  const line = 'Tal runs the oven';
  for (const state of ['answered', 'dismissed', 'done']) assert.deepEqual(waitingLines(mk({ done: [closed('T1', [line], {}, { asks: [ask(state)] })] })), [], state);
  assert.deepEqual(waitingLines(mk({ done: [closed('T1', [line], {}, { resolvedAsks: [{ kind: 'left', text: line, state: 'dismissed', at: '' }] })] })), []);
  assert.deepEqual(waitingLines(mk({ done: [closed('T1', [line])], todo: [task('T5', { title: line, reviewOf: 'T1' })] })), []);
  // A question on another ticket that names this one carries one line.
  const doc = mk({ done: [closed('T1', [line, 'Tal pastes the key'])], todo: [task('T7', { asks: [ask('open', { details: 'left over from T1, the oven' })] })] });
  assert.equal(waitingLines(doc).length, 1);
  // A line naming a question the gate accepted stays quiet after it is answered.
  const named = mk({ done: [closed('T1', ['Tal runs the oven (asked on T9)']), task('T9', { asks: [ask('answered', { resolvedAt: '2026-12-24T00:00:00Z' })] })] });
  assert.deepEqual(waitingLines(named), []);
});

test('PRO241: an open question on a closed ticket shows on no page, so it carries nothing', () => {
  const doc = mk({ done: [closed('T1', ['Tal runs the oven'], {}, { asks: [{ ...ASK }] })] });
  assert.equal(waitingLines(doc).length, 1);
});

test('PRO241: update --resolve-left drops the line and the epic\'s copy, and the sweep goes quiet', () => {
  const doc = mk({
    done: [closed('T1', ['keep me', 'Tal runs the oven'], {}, { parentId: 'T2' })],
    archive: [closed('T2', ['T1: keep me', 'T1: Tal runs the oven'], {}, { type: 'epic' })],
  });
  const bad = run(doc, 'tasks', 'update', 'T1', '--resolve-left', '3');
  assert.match(bad.r.stderr, /between 1 and 2/);
  const { r, out } = run(doc, 'tasks', 'update', 'T1', '--resolve-left', '2');
  assert.equal(r.status, 0, r.stderr);
  const of = id => out.sections.flatMap(s => s.tasks).find(t => t.id === id).result.left;
  assert.deepEqual([of('T1'), of('T2')], [['keep me'], ['T1: keep me']]);
  assert.deepEqual(waitingLines(out), []);
});

test('PRO241: lint warns about a waiting line on a closed ticket', () => {
  const { r } = run(mk({ done: [closed('T1', ['Tal runs the oven'])] }), 'tasks', 'lint');
  assert.match(r.stderr, /T1 is closed but a line waits on Tal with no question: "Tal runs the oven".*--resolve-left 1/);
});

test('PRO241: resolving or clearing a child\'s Unverified line takes the epic\'s copy with it', () => {
  const line = 'tried: rendered it; needs-tal: taste: is the crust right';
  const doc = mk({
    done: [closed('T1', [], { unverified: [line] }, { parentId: 'T2' })],
    archive: [closed('T2', [], { unverified: [`T1: ${line}`] }, { type: 'epic' })],
  });
  for (const flags of [['--resolve-unverified', '1'], ['--clear-unverified']]) {
    const { r, out } = run(structuredClone(doc), 'tasks', 'update', 'T1', ...flags);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(waitingLines(out), [], flags[0]);
  }
});
