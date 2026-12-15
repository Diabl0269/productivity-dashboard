/**
 * cli/test/ticket-store-guard.test.js (PRO197): views read and write tickets only through
 * dashboard/js/ticket-store.js.
 *
 * Report mode with a ratchet: it lists every dashboard/js/ file outside the store that still reaches into
 * the ticket rows directly (`getState().tasks`, `state.tasks`, `taskState.tasks`, `tasksBySection`,
 * `stateToDoc`) and compares each file's count with cli/test/fixtures/ticket-store-baseline.json. A count
 * may only fall: a new file or a higher count fails, and so does a baseline left above the real count
 * (lower it in the same change, so the next change cannot quietly spend the gap). PRO202 turns it strict:
 * every file at zero, baseline deleted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');
const JS_DIR = path.join(ROOT, 'dashboard', 'js');
const BASELINE = path.join(here, 'fixtures', 'ticket-store-baseline.json');
const STORE = new Set(['ticket-store.js']);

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

test('ticket-store guard: direct ticket-row access only falls (report mode)', (t) => {
  const counts = countAccesses();
  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  t.diagnostic(`old-style ticket accesses: ${total} in ${Object.keys(counts).length} files outside ticket-store.js`);
  for (const [file, n] of Object.entries(counts)) t.diagnostic(`  ${file}: ${n}`);

  const problems = [];
  for (const [file, n] of Object.entries(counts)) {
    const allowed = baseline[file] || 0;
    if (n > allowed) problems.push(`${file}: ${n} direct ticket accesses (baseline ${allowed}); read and write through ticket-store.js instead`);
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const n = counts[file] || 0;
    if (n < allowed) problems.push(`${file}: baseline says ${allowed}, the file has ${n}; lower it in cli/test/fixtures/ticket-store-baseline.json`);
  }
  assert.deepEqual(problems, []);
});

test('ticket-store guard: the pattern counts each access once', () => {
  const sample = 'taskState.tasks[x]; state.tasks; getState().tasks; tasksBySection(s); stateToDoc(st); myState.tasks; st.tasks';
  assert.equal((sample.match(PATTERN) || []).length, 5);
});
