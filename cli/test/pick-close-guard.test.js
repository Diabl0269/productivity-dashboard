/**
 * cli/test/pick-close-guard.test.js
 * PRO180: a design pick with a board cannot be closed until the answer is recorded, on any close path.
 * Synthetic data only.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { hasRecordedAnswer, unansweredPickBlock } from '../../shared/pick-close-guard.js';
import { planFiling, applyFiling } from '../../shared/review-filing.js';

const CH_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const BOARD = 'https://claude.ai/artifact/SyntheticBoard';
const AT = '2026-03-02T10:00:00.000Z';
const base = { checked: false, priority: 'medium', type: 'task', created: '2026-03-01', updated: null, subtasks: [], checks: [] };
const tk = (id, extra = {}) => ({ ...base, id, title: `Task ${id}`, ...extra });
const pick = (id, extra = {}) => tk(id, { title: 'Co-task: pick the menu look', labels: ['design'], links: [{ url: BOARD, label: 'Design canvas' }], ...extra });
const mk = by => ({ version: 1, meta: { dailyPlan: { date: '2026-01-01', taskIds: [], carriedIds: [] } }, sections: ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'].map(id => ({ id, name: id, tasks: by[id] || [] })) });
const epic = () => tk('T9', { type: 'epic', title: 'Menu epic' });
const build = () => tk('T8', { title: 'Build the menu', parentId: 'T9' });

function home(doc) { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-pro180-')); fs.writeFileSync(path.join(h, 'tasks.json'), JSON.stringify(doc)); return h; }
const run = (h, ...args) => spawnSync(process.execPath, [CH_SCRIPT, 'tasks', ...args], { encoding: 'utf8', env: { ...process.env, CH_HOME: h, CH_NO_CHECK_PROJECT_GATE: '1' } });
const read = h => JSON.parse(fs.readFileSync(path.join(h, 'tasks.json'), 'utf8'));
const where = (h, id) => read(h).sections.find(s => s.tasks.some(t => t.id === id))?.id;
const get = (h, id) => read(h).sections.flatMap(s => s.tasks).find(t => t.id === id);

/** The command is refused with the way out, and the ticket stays where it was. */
function refused(h, args, section = 'todo') {
  const r = run(h, ...args);
  assert.equal(r.status, 1, `${args.join(' ')} should be refused\n${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes('ch tasks ask T1 "'), r.stderr);
  assert.ok(r.stderr.includes(`--board ${BOARD} --tag unblocks`), r.stderr);
  assert.ok(r.stderr.includes('--details "'), r.stderr);
  assert.equal(where(h, 'T1'), section);
}
const ok = (h, ...args) => { const r = run(h, ...args); assert.equal(r.status, 0, r.stderr); return r; };

test('done, move done, move review and move archive refuse an unanswered pick', () => {
  const h = home(mk({ todo: [pick('T1')] }));
  refused(h, ['done', 'T1']);
  refused(h, ['move', 'T1', 'done']);
  refused(h, ['move', 'T1', 'review']);
  refused(h, ['move', 'T1', 'archive']);
  ok(h, 'move', 'T1', 'in-progress');
});

test('review refuses an epic-child pick whose board arrives in the same call (--design-link)', () => {
  const h = home(mk({ todo: [pick('T1', { links: [], parentId: 'T9' }), build()], 'in-progress': [epic()] }));
  refused(h, ['review', 'T1', '--shipped', 'Board drawn', '--no-checks', 'nothing to see', '--allow-design-no-checks', 'on the board', '--design-link', BOARD]);
  assert.equal(get(h, 'T9').result, undefined, 'nothing rolled into the epic');
});

test('review refuses a standalone pick, check or not', () => {
  const h = home(mk({ todo: [pick('T1')] }));
  refused(h, ['review', 'T1', '--shipped', 'Board drawn', '--check', 'Comment A, B or C on the board?']);
});

test('review --rollup and ticking the last check leave an unanswered pick in review', () => {
  const inReview = extra => pick('T1', { checked: true, checks: [{ text: 'Which look?', checked: false }], ...extra });
  const h = home(mk({ review: [inReview({ parentId: 'T9' })], todo: [build()], 'in-progress': [epic()] }));
  const r = ok(h, 'review', '--rollup');
  assert.match(r.stderr, /left in review: T1/);
  assert.equal(where(h, 'T1'), 'review');

  const h2 = home(mk({ review: [inReview()] }));
  const r2 = ok(h2, 'update', 'T1', '--check-check', '1');
  assert.match(r2.stderr, /left in review: T1/);
  assert.equal(where(h2, 'T1'), 'review');
  assert.equal(get(h2, 'T1').checks[0].checked, true, 'the tick itself is kept');
  ok(h2, 'ready', '--apply-auto');
  assert.equal(where(h2, 'T1'), 'review', 'the sweep leaves it too');
  const doc = read(h2);
  doc.sections.find(s => s.id === 'review').tasks[0].reviewNotes = [{ n: 1, text: 'tidy the spacing', state: 'new', kind: 'fix', at: AT }];
  applyFiling(doc, planFiling(doc, { ticket: 'T1' }), { newId: () => 'T50', now: AT });
  assert.ok(doc.sections.find(s => s.id === 'review').tasks.some(t => t.id === 'T1'), 'filing its notes leaves it in review');
});

test('update --check refuses an unanswered pick', () => {
  const h = home(mk({ todo: [pick('T1')] }));
  refused(h, ['update', 'T1', '--check']);
  assert.equal(get(h, 'T1').checked, false);
});

test('--allow-unanswered-pick needs a reason, records it, and the ticket stays closable', () => {
  const h = home(mk({ todo: [pick('T1')] }));
  const empty = run(h, 'done', 'T1', '--allow-unanswered-pick', ' ');
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /needs a reason/);
  ok(h, 'move', 'T1', 'review', '--allow-unanswered-pick', 'the question moved to the build');
  assert.match(get(h, 'T1').decisions.at(-1).text, /allow-unanswered-pick.*moved to the build/);
  ok(h, 'done', 'T1');
  assert.equal(where(h, 'T1'), 'done');
});

test('an open question does not close the pick; an answered one does', () => {
  const h = home(mk({ todo: [pick('T1')] }));
  ok(h, 'ask', 'T1', 'Which menu look?', '--details', 'Open the board and compare the three menu looks in all four themes before you pick.', '--option', 'A: round', '--option', 'B: flat', '--board', BOARD, '--tag', 'unblocks');
  assert.equal(run(h, 'done', 'T1').status, 1);
  ok(h, 'answer', 'T1', '1', 'A');
  ok(h, 'done', 'T1');
  assert.equal(where(h, 'T1'), 'done');
});

test("a recorded decision with Tal's answer closes the pick", () => {
  const h = home(mk({ todo: [pick('T1')] }));
  ok(h, 'update', 'T1', '--decision', 'Tal picked B on the board (2026-03-02)');
  ok(h, 'done', 'T1');
});

test('what counts as an answer', () => {
  const d = text => hasRecordedAnswer({ decisions: [{ at: AT, text }] });
  for (const text of [
    'Tal 2026-03-02: asked "Which look?": B',
    'Design decision (Tal, 2026-03-02, board comment): option B',
    'Tal picked C on the board (2026-03-02 comments)',
    "Tal OK'd closing.",
  ]) assert.equal(d(text), true, text);
  for (const text of [
    "No 'How to check it' line: not needed",
    'Recommended option B: it fits the column',
    'Wait until Tal has picked on the board',
    'Tal 2026-03-02: parked "Which look?": not now',
    'closed: its last ask was answered; the notes run files the answer',
  ]) assert.equal(d(text), false, text);
  const a = extra => hasRecordedAnswer({ asks: [{ n: 1, text: 'Which?', ...extra }] });
  assert.equal(a({ state: 'answered', answer: 'A' }), true);
  assert.equal(a({ state: 'done' }), true);
  assert.equal(a({ state: 'open' }), false);
  assert.equal(a({ state: 'dismissed' }), false);
  assert.equal(a({ state: 'done', mergePr: 'https://github.com/o/r/pull/1' }), false);
});

test('tickets that do not ask for a pick, or have no board, are not blocked', () => {
  const links = [{ url: BOARD, label: 'Design canvas' }];
  for (const t of [
    tk('T1', { title: 'Design: draw the menu', labels: ['design'], links }),
    tk('T1', { title: 'Build the menu as picked', links }),
    tk('T1', { title: 'Build the picker', labels: ['design'], links }),
    tk('T1', { title: 'Co-task: submit the store form', links: [{ url: BOARD, label: 'Report' }] }),
    pick('T1', { links: [] }),
    pick('T1', { links: [{ url: 'https://example.com/x', label: 'doc' }] }),
  ]) assert.equal(unansweredPickBlock(t), '', t.title);
  const h = home(mk({ todo: [tk('T1', { title: 'Design: draw the menu', labels: ['design'], links })] }));
  ok(h, 'done', 'T1');
});
