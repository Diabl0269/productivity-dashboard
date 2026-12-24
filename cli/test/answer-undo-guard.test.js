// AGE430, bug kind `undo-gap`: an answer on a question card must wait in answer-undo.js (Undo, 10 s) before it writes.
// Guard for every instance: in the two answer surfaces, commitReviewChange may only be called from allow-listed functions,
// resolveAsk / resolveInterpretation only from the commit function, and any dashboard file that resolves a question AND
// commits must import answer-undo.js. A new direct-write answer path fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dashboard/js');
const read = f => fs.readFileSync(path.join(JS, f), 'utf8');
const strip = src => src.split('\n').map(l => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');

/** [{ fn, text }] for each call `name(` that is not a declaration, with its enclosing top-level function. */
function callsOf(src, name) {
  const code = strip(src);
  const heads = [...code.matchAll(/^(?:export )?(?:async )?function (\w+)/gm)].map(m => ({ fn: m[1], at: m.index }));
  const out = [];
  for (const m of code.matchAll(new RegExp(`(?<![\\w.])${name}\\(`, 'g'))) {
    if (/function\s+$/.test(code.slice(Math.max(0, m.index - 10), m.index))) continue;
    if (/^import\b/m.test(code.slice(code.lastIndexOf('\n', m.index) + 1, m.index)) ) continue;
    const head = [...heads].reverse().find(h => h.at < m.index);
    out.push(head ? head.fn : '(top level)');
  }
  return out;
}
const only = (calls, allowed) => calls.filter(fn => !allowed.includes(fn));

// Functions allowed to call commitReviewChange, each with its reason.
const COMMIT_OK = {
  'asks-strip.js': {
    commitAnswer: 'the commit path: reached only from the holdAnswer closure (and Start it now, below)',
    renderResolvedAsks: 'Reopen puts a question back: not an answer',
    checkMergedPrs: 'a merged PR closes its merge ask on the server side: not an answer',
  },
  'interpretation-card.js': {
    commitAnswer: 'the commit path: reached only from the holdAnswer closure',
  },
};

test('answer surfaces call commitReviewChange only from allow-listed functions', () => {
  for (const [file, ok] of Object.entries(COMMIT_OK)) {
    const bad = only(callsOf(read(file), 'commitReviewChange'), Object.keys(ok));
    assert.deepEqual(bad, [], `${file}: commitReviewChange called outside ${Object.keys(ok).join(', ')} (from ${bad.join(', ')}): hold the answer with holdAnswer (answer-undo.js)`);
    assert.ok(callsOf(read(file), 'commitReviewChange').includes('commitAnswer'), `${file}: commitAnswer no longer saves`);
  }
});

test('resolveAsk / resolveInterpretation run only inside commitAnswer', () => {
  assert.deepEqual(only(callsOf(read('asks-strip.js'), 'resolveAsk'), ['commitAnswer']), [], 'asks-strip.js resolves a question outside commitAnswer');
  assert.deepEqual(only(callsOf(read('interpretation-card.js'), 'resolveInterpretation'), ['commitAnswer']), [], 'interpretation-card.js resolves a question outside commitAnswer');
});

test('commitAnswer is reached only through a hold (Start it now is the one instant exception)', () => {
  // asks-strip: applyAnswer holds; answerOption calls commitAnswer directly only for Start it now (opens Claude at once).
  assert.deepEqual(only(callsOf(read('asks-strip.js'), 'commitAnswer'), ['applyAnswer', 'answerOption']), []);
  assert.deepEqual(callsOf(read('interpretation-card.js'), 'commitAnswer'), ['answer']);
  for (const [file, fn] of [['asks-strip.js', 'applyAnswer'], ['interpretation-card.js', 'answer']]) {
    assert.ok(callsOf(read(file), 'holdAnswer').includes(fn), `${file}: ${fn} must call holdAnswer`);
  }
  // every button / keyboard handler goes through applyAnswer (asks-strip) or answer (interpretation-card).
  const asks = callsOf(read('asks-strip.js'), 'applyAnswer');
  for (const fn of ['textBox', 'renderAskCard', 'answerOption']) assert.ok(asks.includes(fn), `asks-strip.js ${fn} must answer through applyAnswer`);
  const interp = callsOf(read('interpretation-card.js'), 'answer');
  assert.ok(interp.includes('renderInterpretationCard'), 'OK / Not this must answer through answer()');
});

test('a dashboard file that resolves a question and commits imports answer-undo.js', () => {
  for (const f of fs.readdirSync(JS).filter(x => x.endsWith('.js'))) {
    const code = strip(read(f));
    const resolves = /import[^;]*\bresolve(Ask|Interpretation)\b/.test(code);
    const commits = /import[^;]*\bcommitReviewChange\b/.test(code);
    if (resolves && commits) assert.match(code, /from '\.\/answer-undo\.js'/, `${f} resolves questions and saves but does not hold the answer (answer-undo.js)`);
  }
});
