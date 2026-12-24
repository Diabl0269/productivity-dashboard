// BAC305, bug kind `counted-but-not-shown`: every "n/m checked" equals the check rows its list draws, on every surface
// that counts checks (Checks page, Home > Lanes, the ticket window), with an open question linked to an epic's check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkListRows, askHandle } from '../../shared/check-list-rows.js';
import { openAsks, groupAsks } from '../../shared/asks.js';
import { checksPageItems } from '../../shared/open-checks.js';
import { reviewQueue, checksOnOpenWork, checkProgress } from '../../shared/review.js';

const JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dashboard/js');
const ask = (n, text, extra = {}) => ({ n, state: 'open', text, at: '2026-11-01T09:00:00Z', ...extra });
const check = (text, extra = {}) => ({ text, checked: false, addedAt: '2026-11-01T08:00:00Z', ...extra });
const task = (id, extra) => ({ id, title: id, type: 'task', checked: false, subtasks: [], description: '', ...extra });

function makeDoc(section) {
  const epic = task('T1', {
    type: 'epic',
    checks: [check('shape', { checked: true }), check('colour'), check('size'), check('handed on', { handedTo: 'T9' }), check('weight')],
  });
  const child = task('T2', {
    parentId: 'T1',
    // One question links two checks of the epic; a second one links none.
    asks: [ask(1, 'Which colour and size?', { checkRefs: [{ id: 'T1', text: 'colour' }, { id: 'T1', text: 'size' }] }), ask(2, 'Glass or steel?')],
  });
  return { sections: [{ id: section, tasks: [epic] }, { id: 'todo', tasks: [child] }] };
}

function listOf(doc, held) {
  const asks = groupAsks(openAsks(doc));
  const epic = doc.sections.flatMap(s => s.tasks).find(t => t.id === 'T1');
  const familyAsks = asks.filter(c => c.members.some(m => m.id === 'T1' || m.id === 'T2'));
  return { epic, rows: checkListRows({ taskId: 'T1', checks: epic.checks, asks, familyAsks, held }) };
}

const tally = rows => ({
  done: rows.filter(r => r.counted && (r.check.checked || r.check.handedTo)).length,
  total: rows.filter(r => r.counted).length,
});

for (const [name, held] of [['open', undefined], ['answer waiting for its Undo', () => ({ label: 'A: Round' })]]) {
  test(`every checked/total count equals the rows its list draws (question ${name})`, () => {
    for (const section of ['review', 'in-progress']) {
      const doc = makeDoc(section);
      const { epic, rows } = listOf(doc, held);
      const drawn = tally(rows);
      assert.deepEqual(drawn, { done: 2, total: 5 }, `${section}: every check is a row`);
      const counts = {
        'ticket window': checkProgress(epic),
        'Checks page': checksPageItems(doc).find(i => i.type === 'check' && i.id === 'T1').checks,
        'Home > Lanes': (section === 'review' ? reviewQueue(doc) : checksOnOpenWork(doc)).find(i => i.id === 'T1').checks,
      };
      for (const [surface, got] of Object.entries(counts)) assert.deepEqual({ done: got.done, total: got.total }, drawn, `${section}: ${surface}`);
    }
  });
}

test('a linked question is one row in its check\'s place, and the card is drawn once', () => {
  const { rows } = listOf(makeDoc('review'));
  assert.deepEqual(rows.map(r => r.type), ['check', 'question', 'settled', 'check', 'check', 'ask']);
  assert.equal(rows[5].counted, false, 'a question with no check does not change n/m');
  assert.equal(rows[5].card.text, 'Glass or steel?');
  assert.equal(rows[1].handle, askHandle(rows[1].card));
});

test('a waiting answer draws no card and asks nothing again', () => {
  const { rows } = listOf(makeDoc('review'), () => ({ label: 'B: Square' }));
  assert.deepEqual(rows.map(r => r.type), ['check', 'answered', 'answered', 'check', 'check']);
});

test('a ticked check a question still links is a plain row', () => {
  const doc = makeDoc('review');
  doc.sections[0].tasks[0].checks[1].checked = true;
  assert.equal(listOf(doc).rows[1].type, 'check');
});

test('the check grid draws from the row model', () => {
  const code = fs.readFileSync(path.join(JS, 'run-plan-review.js'), 'utf8');
  assert.match(code, /checkListRows\(/, 'renderCheckGrid must take its rows from shared/check-list-rows.js');
});
