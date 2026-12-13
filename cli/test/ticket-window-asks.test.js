// AGE431: a ticket's window draws its open questions as cards. The pure parts: the text line of an open ask is
// dropped when its card is drawn, a question row on Overview opens the window on the card, and the guard for the
// sibling-gap kind: every surface that draws a ticket's checks also draws its open asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askLines } from '../../shared/asks.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

test('askLines: an open ask drawn as a card is skipped, others stay', () => {
  const task = { asks: [
    { n: 1, state: 'open', text: 'Round or square?', options: [{ key: 'A', text: 'Round' }] },
    { n: 2, state: 'open', text: 'Glass or steel?' },
    { n: 3, state: 'answered', text: 'Old one?', answer: 'B' },
  ] };
  assert.equal(askLines(task).length, 3);
  const lines = askLines(task, { skip: new Set(['1', '3']) }); // an answered ask is never skipped
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Glass or steel/);
  assert.match(lines[1], /Old one\? \(answered: B\)/);
});

test('Overview: a question row opens its ticket window on the card', () => {
  const src = read('shared', 'home-overview.js');
  assert.match(src, /askTarget = id => \(\{ ticket: id, landOnAsk: true \}\)/);
  assert.match(read('dashboard', 'js', 'home-overview-view.js'), /target\.landOnAsk \? \{ landOnAsk: true \}/);
  assert.match(read('dashboard', 'js', 'ticket-id-button.js'), /opts\.landOnAsk \? \{ landOnAsk: true \}/);
  assert.match(read('dashboard', 'js', 'home-overview-cards.js'), /data-kind="question"[\s\S]{0,700}landOnAsk: true/);
});

test('sibling-gap guard: every module that draws a ticket\'s checks in its window also draws its asks', () => {
  const js = path.join(root, 'dashboard', 'js');
  const drawsChecks = fs.readdirSync(js).filter(f => f.endsWith('.js') && f !== 'task-detail-checks.js'
    && /\bbuildCheckGrid\(/.test(fs.readFileSync(path.join(js, f), 'utf8')));
  assert.ok(drawsChecks.includes('task-detail.js'), 'the window draws checks through buildCheckGrid');
  for (const f of drawsChecks) {
    const src = fs.readFileSync(path.join(js, f), 'utf8');
    assert.match(src, /\bbuildAskCards\(/, `${f} draws a ticket's checks, so it must draw its open asks (buildAskCards)`);
  }
});
