/**
 * cli/test/ticket-store-guard.test.js (PRO197): views read and write tickets only through
 * dashboard/js/ticket-store.js.
 *
 * Strict (PRO202): no dashboard/js/ file outside the store modules (STORE below) may reach into the ticket rows
 * directly (`getState().tasks`, `state.tasks`, `taskState.tasks`, `tasksBySection`, `stateToDoc`). There is no
 * baseline: a new access fails.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const JS_DIR = path.join(ROOT, 'dashboard', 'js');
// The store and the two modules it owns: tasks-full.js (the loader: fills summaries in place) and tasks-ticket-io.js
// (the per-ticket save and its base). Nothing else.
const STORE = new Set(['ticket-store.js', 'tasks-full.js', 'tasks-ticket-io.js']);

// `state.tasks` needs a word boundary before it, so it never counts inside `taskState.tasks` again.
const PATTERN = /getState\(\)\.tasks\b|\bstate\.tasks\b|\btaskState\.tasks\b|\btasksBySection\b|\bstateToDoc\b/g;

function listJs(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listJs(path.join(dir, entry.name), rel));
    else if (entry.name.endsWith('.js')) out.push(rel);
  }
  return out.sort();
}

/** Old-style ticket accesses per file (files with none are left out). */
export function countAccesses() {
  const counts = {};
  for (const rel of listJs(JS_DIR)) {
    if (STORE.has(rel)) continue;
    const n = (fs.readFileSync(path.join(JS_DIR, rel), 'utf8').match(PATTERN) || []).length;
    if (n) counts[rel] = n;
  }
  return counts;
}

test('ticket-store guard: no file outside the store reaches into the ticket rows (strict)', () => {
  const counts = countAccesses();
  const problems = Object.entries(counts).map(([file, n]) => `${file}: ${n} direct ticket accesses; read and write through ticket-store.js instead`);
  assert.deepEqual(problems, []);
});

test('ticket-store guard: the store modules are the only ones exempt', () => {
  for (const rel of STORE) assert.ok(fs.existsSync(path.join(JS_DIR, rel)), `${rel} exists`);
  assert.equal(fs.existsSync(path.join(here, 'fixtures', 'ticket-store-baseline.json')), false, 'no baseline: nothing may be spent');
});

test('ticket-store guard: the pattern counts each access once', () => {
  const sample = 'taskState.tasks[x]; state.tasks; getState().tasks; tasksBySection(s); stateToDoc(st); myState.tasks; st.tasks';
  assert.equal((sample.match(PATTERN) || []).length, 5);
});
