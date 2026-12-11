/**
 * cli/test/superseded-check.test.js
 * PRO160 (kind check-tal-should-not-get): a check left by a child that was merged into a shipped ticket
 * never reaches review. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { supersededBy, pruneSupersededChecks, rollUpIntoEpic } from '../../shared/review.js';

process.env.CH_NO_CHECK_PROJECT_GATE = '1';
const CH_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');

const note = (text) => ({ at: '2026-12-01T00:00:00.000Z', text });
function makeDoc() {
  return {
    sections: [
      { id: 'in-progress', name: 'In progress', tasks: [{ id: 'T901', title: 'Epic', type: 'epic', checks: [
        { text: 'T911: old usage line at the bottom', checked: false },
        { text: 'T911: ticked already', checked: true },
        { text: 'T912: still real', checked: false },
      ] }] },
      { id: 'review', name: 'Ready for review', tasks: [{ id: 'T913', title: 'Replacement', parentId: 'T901' }] },
      { id: 'archive', name: 'Archive', tasks: [
        { id: 'T911', title: 'Old', parentId: 'T901', notes: [note('Duplicate: merged into T913 (redesign)')] },
      ] },
      { id: 'todo', name: 'To do', tasks: [
        { id: 'T912', title: 'Live', parentId: 'T901' },
        { id: 'T914', title: 'Merged into an unshipped one', parentId: 'T901', notes: [note('merged into T915')] },
        { id: 'T915', title: 'Not shipped', parentId: 'T901' },
      ] },
    ],
  };
}

test('supersededBy needs the replacing ticket to have shipped', () => {
  const doc = makeDoc();
  assert.equal(supersededBy(doc, doc.sections[2].tasks[0]), 'T913');
  assert.equal(supersededBy(doc, doc.sections[3].tasks[1]), '');
  assert.equal(supersededBy(doc, doc.sections[3].tasks[0]), '');
});

test('pruneSupersededChecks drops only the open checks of a superseded child', () => {
  const doc = makeDoc();
  const epic = doc.sections[0].tasks[0];
  const dropped = pruneSupersededChecks(doc, epic);
  assert.deepEqual(dropped, ['T911: old usage line at the bottom']);
  assert.deepEqual(epic.checks.map(c => c.text), ['T911: ticked already', 'T912: still real']);
});

test('a rollup omits the superseded child\'s checks and removes the ones it left before', () => {
  const doc = makeDoc();
  const child = doc.sections[2].tasks[0];
  const r = rollUpIntoEpic(doc, child, ['fresh check from the old ticket']);
  assert.equal(r.added, 0);
  const texts = r.epic.checks.map(c => c.text);
  assert.ok(!texts.some(t => /old usage line|fresh check/.test(t)));
  assert.ok(texts.includes('T912: still real'));
});

test('ch tasks update --add-note "merged into <ID>" drops the epic\'s open check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-pro160-'));
  const doc = makeDoc();
  doc.sections[2].tasks[0].notes = [];
  doc.version = 1;
  for (const sec of doc.sections) for (const t of sec.tasks) Object.assign(t, { checked: false, priority: 'medium', subtasks: [], created: '2026-12-01', updated: null, ...t });
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc));
  const r = spawnSync(process.execPath, [CH_SCRIPT, 'tasks', 'update', 'T911', '--add-note', 'Duplicate: merged into T913'],
    { env: { ...process.env, CH_HOME: dir }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8'));
  const epic = out.sections.flatMap(s => s.tasks).find(t => t.id === 'T901');
  assert.ok(!epic.checks.some(c => /old usage line/.test(c.text)));
  assert.ok(epic.checks.some(c => /still real/.test(c.text)));
});
