/**
 * cli/test/notes-skeleton.test.js
 * PRO185: `notes send` files a ready-made skeleton; `notes fill` writes only the wording (synthetic data only).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { applyFiling, planFiling } from '../../shared/review-filing.js';
import { addFreeNote } from '../../shared/review-notes.js';
import { prepNotes, roundReport, unfilledTickets } from '../../shared/notes-prep.js';
import { unfilledSlots, fillSkeleton } from '../../shared/notes-skeleton.js';
import { isStubEpic } from '../../shared/epic-ready.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const AT = '2026-03-02T09:00:00.000Z';
const task = (id, extra = {}) => ({ id, title: id, checked: false, priority: 'medium', type: 'task', subtasks: [], checks: [], links: [], created: '2026-03-01', ...extra });
const MULTI = 'Zoom snaps to the wrong level\n\n  keep   "quotes" and $& and [[notice]] as typed';
const doc = () => ({ sections: [
  { id: 'todo', name: 'To do', tasks: [task('E2', { type: 'epic', title: 'Canvas fixes', lane: 'canvas', labels: ['model:sonnet'] }),
    task('B1', { title: 'Zoom button snaps wrong level', parentId: 'E2' })] },
  { id: 'review', name: 'Review', tasks: [task('R1', { title: 'Canvas zoom', lane: 'canvas', checks: [{ text: 'Zoom works', checked: false }],
    reviewNotes: [{ n: 1, at: AT, text: MULTI, kind: 'fix', state: 'new', area: 'canvas', check: 'Zoom works' }] })] },
  { id: 'done', name: 'Done', tasks: [task('R2', { title: 'Closed', checked: true, parentId: 'E2',
    asks: [{ n: 1, at: AT, text: 'Which ring?', state: 'answered', answer: 'A: Thin', details: 'because', options: [{ key: 'A', text: 'Thin' }, { key: 'B', text: 'Thick' }] }] })] },
] });
const file = (d, hints) => {
  let n = 10;
  return applyFiling(d, planFiling(d), { newId: () => `N${++n}`, now: AT, hints });
};
const get = (d, id) => d.sections.flatMap(s => s.tasks).find(t => t.id === id);
const FILL = { title: 'Zoom lands on the right level', notice: 'Zoom stops at 100%.', why: 'It was off.', check: '1. Click zoom.\n2. See 100%.', technical: 'canvas.js:12 rounds twice.' };

test('skeleton: ticket note holds headings, empty slots, verbatim quote, source, route and duplicate hints', () => {
  const d = doc();
  const hints = Object.fromEntries(prepNotes(d).items.map(i => [i.handle, { dupes: i.dupes }]));
  file(d, hints);
  const t = get(d, 'N11');
  assert.deepEqual(unfilledSlots(t.description), ['notice', 'why', 'check', 'technical']);
  for (const h of ['## In plain words', '## Technical detail (for Claude)', "**What you'll notice:** [[notice]]", '**Why it matters:** [[why]]', '**How to check it:** [[check]]']) {
    assert.ok(t.description.includes(h), h);
  }
  assert.ok(t.description.includes('Original note:\n> Zoom snaps to the wrong level\n>\n>   keep   "quotes" and $& and [[notice]] as typed\n'));
  assert.match(t.description, /^Source: review note R1#1\.$/m);
  assert.match(t.description, /On the check: "Zoom works"\./);
  assert.match(t.description, /Filed as: kind fix, area canvas, route E2 "Canvas fixes", model:sonnet \(judge it\)\./);
  assert.match(t.description, /Possible duplicates .*B1 "Zoom button snaps wrong level"/);
});

test('skeleton: free note and answered ask', () => {
  const d = doc();
  addFreeNote(d, { text: 'crust burns', project: 'bakery', area: 'canvas', where: 'oven-box', now: AT });
  const out = file(d);
  const free = get(d, out.filed.find(f => f.handle === 'free#1').id);
  assert.deepEqual(unfilledSlots(free.description).length, 4);
  assert.match(free.description, /Original note:\n> crust burns\n/);
  assert.match(free.description, /^Source: review note free#1\.$/m);
  assert.match(free.description, /Place: oven-box\./);
  const ans = get(d, out.filed.find(f => f.handle === 'R2#ask1').id);
  assert.match(ans.description, /Original answer:\n> A: Thin\n> because\n/);
  assert.match(ans.description, /^Source: answered ask R2#ask1\.$/m);
  assert.match(ans.description, /Question: Which ring\?\nOptions: A: Thin; B: Thick/);
  assert.equal(unfilledSlots(ans.description).length, 4);
});

test('fill: keeps quote, source and fixed text byte for byte; sets the title', () => {
  const d = doc();
  file(d);
  const t = get(d, 'N11');
  const before = t.description;
  fillSkeleton(t, FILL, { today: '2026-03-03' });
  assert.equal(t.title, FILL.title);
  assert.equal(t.updated, '2026-03-03');
  assert.deepEqual(unfilledSlots(t.description), []);
  const expected = before
    .replace('[[notice]]', () => FILL.notice).replace('[[why]]', () => FILL.why)
    .replace('[[check]]', () => FILL.check).replace('\n[[technical]]\n', () => `\n${FILL.technical}\n`);
  // the quoted note holds a literal "[[notice]]": only the real slot is filled
  assert.ok(before.includes('as typed'), 'sanity');
  const quote = before.slice(before.indexOf('Original note:'));
  assert.ok(t.description.endsWith(quote), 'quote, source and fixed lines untouched');
  assert.ok(t.description.includes('[[notice]] as typed'), 'a slot-looking word inside the quote stays');
  assert.equal(t.description.includes(`**What you'll notice:** ${FILL.notice}\n**Why it matters:** ${FILL.why}\n**How to check it:** ${FILL.check}\n\n## Technical detail (for Claude)\n${FILL.technical}\n\nOriginal note:`), true);
  assert.notEqual(expected, '');
});

test('fill: refuses unknown or missing slots, blanks, and a filled ticket, changing nothing', () => {
  const d = doc();
  file(d);
  const t = get(d, 'N11');
  const snap = JSON.stringify(t);
  assert.throws(() => fillSkeleton(t, { ...FILL, extra: 'x' }), /unknown slot\(s\) extra/);
  const { why, ...noWhy } = FILL;
  assert.throws(() => fillSkeleton(t, noWhy), /missing why/);
  assert.throws(() => fillSkeleton(t, { ...FILL, check: '  ' }), /check must be non-empty/);
  assert.throws(() => fillSkeleton(t, { ...FILL, technical: 'a\n[[why]]\nb' }), /slot marker/);
  assert.equal(JSON.stringify(t), snap);
  fillSkeleton(t, FILL);
  assert.throws(() => fillSkeleton(t, FILL), /no empty slot/);
});

test('report: a filed ticket is raw until its slots are filled, then not', () => {
  const d = doc();
  file(d);
  const lines = () => roundReport(d, '2026-03-02').lines;
  assert.ok(lines().length >= 1 && lines().every(l => l.raw === true));
  assert.deepEqual(roundReport(d, '2026-03-02').notInvestigated.sort(), lines().map(l => l.id).sort());
  fillSkeleton(get(d, 'N11'), FILL);
  const after = roundReport(d, '2026-03-02');
  assert.equal(after.lines.find(l => l.id === 'N11').raw, false);
  assert.ok(!after.notInvestigated.includes('N11'));
  
  // the quoted note names "Source: review note" but that no longer counts as raw
  assert.match(get(d, 'N11').description, /Source: review note R1#1/);
});

test('epic stub detection: the new epic is still a stub, the skeleton child is not an epic stub', () => {
  const d = doc();
  d.sections[0].tasks = d.sections[0].tasks.filter(t => t.id !== 'E2'); // forces a new epic
  d.sections[2].tasks = [];
  file(d);
  const epic = d.sections.flatMap(s => s.tasks).find(t => t.type === 'epic');
  assert.equal(isStubEpic(epic), true);
  assert.equal(isStubEpic(get(d, 'N12')), false);
});

test('CLI: send then notes fill (single file, batch file), report, refusals; on a throwaway CH_HOME', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pro185-'));
  const real = JSON.stringify({ version: 1, ...doc() }).replace(/\bE2\b/g, 'T20').replace(/\bB1\b/g, 'T21').replace(/\bR1\b/g, 'T22').replace(/\bR2\b/g, 'T23');
  fs.writeFileSync(path.join(home, 'tasks.json'), real);
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'cli/index.js'), 'tasks', ...args], { env: { ...process.env, CH_HOME: home }, encoding: 'utf8' });
  const read = () => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'));
  const sent = run('notes', 'send', '--json');
  assert.equal(sent.status, 0, sent.stderr);
  const ids = JSON.parse(sent.stdout).filed.map(f => f.id);
  const rep = () => JSON.parse(run('notes', 'report', '--since', '2026-01-01', '--json').stdout);
  assert.equal(rep().notInvestigated.length, ids.length);
  const f1 = path.join(home, 'one.json');
  fs.writeFileSync(f1, JSON.stringify(FILL));
  const bad = path.join(home, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify({ ...FILL, nope: 1 }));
  const refused = run('notes', 'fill', ids[0], '--json', bad);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr + refused.stdout, /unknown slot/);
  assert.equal(rep().notInvestigated.length, ids.length, 'a refusal changes nothing');
  assert.equal(run('notes', 'fill', ids[0], '--json', f1).status, 0);
  assert.equal(read().sections.flatMap(s => s.tasks).find(t => t.id === ids[0]).title, FILL.title);
  assert.equal(rep().notInvestigated.length, ids.length - 1);
  const f2 = path.join(home, 'many.json');
  fs.writeFileSync(f2, JSON.stringify(ids.slice(1).map(id => ({ ...FILL, id, title: `T ${id}` }))));
  assert.equal(run('notes', 'fill', '--json', f2).status, 0);
  assert.deepEqual(rep().notInvestigated, []);
  assert.match(run('notes', 'fill', ids[0], '--json', f1).stderr, /no empty slot/);
});

test('unfilledTickets lists open skeletons whenever filed, not done or filled ones (PRO194)', () => {
  const slot = '**What you\'ll notice:** [[notice]]';
  const d = { sections: [
    { id: 'todo', tasks: [task('A1', { description: slot }), task('A2', { description: 'filled' }), task('A3', { description: slot, checked: true })] },
    { id: 'archive', tasks: [task('A4', { description: slot })] },
  ] };
  assert.deepEqual(unfilledTickets(d).map(t => t.id), ['A1']);
});
