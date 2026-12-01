/**
 * cli/test/report-not-linked.test.js
 * AGE304, bug kind report-not-linked: a ticket whose title promises a report is refused at
 * `ch tasks review` unless it holds a link or evidence file (or --allow-no-report says why).
 * Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { reportLinkProblem } from '../lib/report-link.js';

process.env.CH_NO_CHECK_PROJECT_GATE = '1';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');

function makeHome(title, links) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-report-test-'));
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), 'utf8'));
  for (const s of doc.sections) for (const t of s.tasks) for (const st of t.subtasks || []) st.checked = true;
  const t1 = doc.sections.flatMap(s => s.tasks).find(t => t.id === 'T1');
  t1.labels = [];
  t1.title = title;
  if (links) t1.links = links;
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  return home;
}
const run = (args, home) => {
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env: { ...process.env, CH_HOME: home }, encoding: 'utf8' });
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? 2 };
};
const taskOf = (home, id) => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections.flatMap(s => s.tasks).find(t => t.id === id);
const base = ['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Open the panel: the label reads Gain'];
const URL = 'https://claude.ai/artifact/abc';

test('pure: only a report title with no link or evidence is a problem', () => {
  assert.match(reportLinkProblem({ id: 'T1', title: 'Cost report for the daily run' }), /nothing to open/);
  assert.equal(reportLinkProblem({ id: 'T1', title: 'Fix the panel' }), null);
  assert.equal(reportLinkProblem({ id: 'T1', title: 'Cost report', links: [{ url: URL }] }), null);
  assert.equal(reportLinkProblem({ id: 'T1', title: 'Cost report', newLinks: [{ url: URL }] }), null);
  assert.equal(reportLinkProblem({ id: 'T1', title: 'Cost report', evidence: ['r.html'] }), null);
  assert.equal(reportLinkProblem({ id: 'T1', title: 'Cost report', allow: 'summary only' }), null);
});

test('a report ticket with no link is refused at review, nothing written', () => {
  const home = makeHome('Weekly cost report');
  const r = run(base, home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /promises a report/);
  assert.match(r.stderr, /--add-link/);
  assert.notEqual(taskOf(home, 'T1').result?.shipped?.length, 1);
});

test('--add-link or an existing link lets a report ticket through', () => {
  let r = run([...base, '--add-link', URL, '--link-label', 'Cost report'], makeHome('Weekly cost report'));
  assert.equal(r.status, 0, r.stderr);
  r = run(base, makeHome('Weekly cost report', [{ url: URL, label: 'Report' }]));
  assert.equal(r.status, 0, r.stderr);
});

test('--allow-no-report needs a reason and then passes; other titles are untouched', () => {
  const home = makeHome('Weekly cost report');
  let r = run([...base, '--allow-no-report', ' '], home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /needs a reason/);
  r = run([...base, '--allow-no-report', 'figures live in the ticket'], home);
  assert.equal(r.status, 0, r.stderr);
  r = run(base, makeHome('Fix the panel'));
  assert.equal(r.status, 0, r.stderr);
});
