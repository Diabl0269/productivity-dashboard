/**
 * PRO179 guard for the bug kind "unexplained-status": every non-ok state Home shows (failed, off, late, unknown,
 * waiting, never run, link only, and each running-strip state) must come with a plain reason string, and every strip count
 * must name its unit. Synthetic bakery data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGhWorkflow, clearGhCache } from '../lib/automation-status.js';
import { healthState, HEALTH_STATES } from '../../shared/home-config-runs.js';
import { boxHealth, boxHealthWords } from '../../shared/home-box-health.js';
import { reasonFor, problemList, healthWords, noRunWords, stripWords, REASON_STATES, STRIP_STATES } from '../../shared/home-status-words.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const ago = min => new Date(NOW - min * 60e3).toISOString();

const SAMPLES = {
  failed: { ok: false, late: false, lastRun: ago(180), detail: 'oven exit code 3', sources: [{ type: 'launchctl', ok: false, detail: 'last exit code 3' }] },
  off: { ok: null, late: false, off: true, lastRun: null, detail: 'not loaded: launchd has no job local.bakery.oven', sources: [{ type: 'launchctl', off: true, ok: null, detail: 'not loaded: launchd has no job local.bakery.oven' }] },
  late: { ok: true, late: true, lastRun: ago(3000), dueBy: ago(60), detail: 'old', sources: [{ type: 'json-file', detail: 'old' }] },
  unknown: { ok: null, late: false, lastRun: null, detail: 'oven.json has no time in "state"', sources: [{ type: 'json-file', ok: null, detail: 'oven.json has no time in "state"' }] },
  waiting: { ok: true, late: false, lastRun: ago(5), waiting: { text: 'flour limit until 14:00' }, detail: 'x', sources: [] },
  outdated: { ok: null, outdated: true, late: false, lastRun: ago(180), detail: 'x', sources: [{ type: 'gh-workflow', ok: null, outdated: true, detail: 'a later commit to main did not rebuild this (it failed on abc1234: Proof the dough)' }] },
  neverRun: { ok: null, late: false, lastRun: null, neverRun: true, detail: 'no runs of "Bake" on main yet', sources: [] },
  unmonitored: { ok: null, late: false, notMonitored: true, reason: 'runs by hand', detail: 'x', sources: [] },
};

test('every non-ok state has a plain, non-empty reason (the guard)', () => {
  for (const state of REASON_STATES) {
    assert.equal(healthState(SAMPLES[state]), state, `sample for ${state} must really be ${state}`);
    const why = reasonFor(SAMPLES[state], NOW);
    assert.ok(why.length > 15, `${state} has no reason`);
    assert.match(why, /\.$/, `${state} reason should be a sentence`);
  }
  // every non-ok state of the shared table is covered by REASON_STATES
  for (const state of Object.keys(HEALTH_STATES)) if (!['ok', 'checking'].includes(state)) assert.ok(REASON_STATES.includes(state), `${state} is a state without a reason`);
  assert.match(reasonFor(SAMPLES.outdated, NOW), /^A later commit to main did not rebuild this/);
  assert.equal(reasonFor(SAMPLES.failed, NOW).length > 0, true);
  assert.equal(reasonFor({ ok: true, lastRun: ago(1) }, NOW), '');
  assert.equal(reasonFor({ checking: true }, NOW), '');
});

test('failed says the last error and when; off says why and since when; late says how long', () => {
  assert.equal(reasonFor(SAMPLES.failed, NOW), 'Its last run failed: last exit code 3. Last sign of activity 3 h ago.');
  const off = reasonFor(SAMPLES.off, NOW);
  assert.match(off, /Not installed: launchd has no job local\.bakery\.oven, so it never starts\./);
  assert.match(off, /never run/);
  assert.match(reasonFor({ ...SAMPLES.off, lastRun: ago(2 * 1440) }, NOW), /last ran 2 days ago/);
  assert.match(reasonFor(SAMPLES.late, NOW), /has not run since 2 days ago.*due 1 h ago/);
});

test('"never seen" is replaced by plain words', () => {
  assert.equal(noRunWords(SAMPLES.off, 'off'), 'never ran');
  assert.equal(noRunWords(SAMPLES.unknown, 'unknown'), 'no run recorded yet');
  assert.equal(noRunWords({ sources: [] }, 'unknown'), 'no live status');
  assert.equal(noRunWords(SAMPLES.neverRun, 'neverRun'), 'never run');
  assert.equal(noRunWords({ ...SAMPLES.neverRun, sinceLogin: true }, 'neverRun'), 'not run since login');
  assert.equal(noRunWords(SAMPLES.unmonitored, 'unmonitored'), 'link only');
  assert.equal(reasonFor(SAMPLES.neverRun, NOW), 'It has never run: no runs of "Bake" on main yet.');
  assert.equal(reasonFor({ ...SAMPLES.neverRun, sinceLogin: true }, NOW), 'It has not run since login.');
  assert.equal(reasonFor(SAMPLES.unmonitored, NOW), 'Link only: runs by hand.');
});

test('the health line names the jobs, failed first, and caps at two', () => {
  const rows = [
    { id: 'a', name: 'Cloud inbox', result: SAMPLES.off },
    { id: 'b', name: 'Backup', result: SAMPLES.failed },
    { id: 'c', name: 'Oven', result: SAMPLES.late },
    { id: 'd', name: 'Fine', result: { ok: true, lastRun: ago(1) } },
  ];
  const problems = problemList(rows, NOW).map(p => ({ ...p, kind: 'automation' }));
  assert.equal(problems.length, 3);
  assert.ok(problems.every(p => p.reason));
  assert.equal(healthWords(problems), 'Backup failed · Cloud inbox is off · +1 more');
  assert.equal(healthWords([]), '');
});

test('every strip state has words that name their unit; sessions come first, epics are their own part', () => {
  for (const st of STRIP_STATES) {
    const w = stripWords({ tickets: { [st]: 3 } }).find(x => x.key === st);
    assert.ok(w, st);
    assert.match(w.text, /^3 tickets /, `${st} must name tickets`);
  }
  const w = stripWords({ sessions: 4, tickets: { working: 4, 'waiting-ci': 2, idle: 8 }, epics: { idle: 2 } });
  assert.deepEqual(w.map(x => x.key), ['sessions', 'working', 'waiting-ci', 'idle', 'epics-idle']);
  assert.equal(w[0].text, '4 sessions on 6 tickets');
  assert.equal(w.find(x => x.key === 'idle').text, '8 tickets with no session (only a worktree or recent commit)');
  assert.equal(w.find(x => x.key === 'epics-idle').text, '2 epics in progress, nothing running');
  assert.deepEqual(stripWords({}), []);
});

test('a failed gh-workflow reason names the branch and the failing job, and a later green run clears it (PRO191)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bakery-gh-'));
  const bin = path.join(dir, 'gh');
  const write = (list, head = 'abc1234') => fs.writeFileSync(bin, `#!/bin/sh
case "$*" in
  "api repos/bakery/oven/commits/main --jq .sha") echo '${head}' ;;
  "run view 5"*) echo '{"jobs":[{"name":"Bake loaves","conclusion":"failure"}]}' ;;
  "run list"*) echo '${JSON.stringify(list)}' ;;
esac
`, { mode: 0o755 });
  const failed = { status: 'completed', conclusion: 'failure', createdAt: new Date(Date.now() - 180 * 60e3).toISOString() /* agoWords reads the real clock */, url: 'https://example.test/run/5', displayTitle: 'Proof the dough', headBranch: 'main', headSha: 'abc1234', event: 'push', databaseId: 5 };
  try {
    clearGhCache();
    write([failed]);
    const bad = await readGhWorkflow({ type: 'gh-workflow', repo: 'bakery/oven', workflow: 'Bake' }, { gh: bin });
    assert.equal(bad.ok, false);
    assert.match(bad.detail, /on main/, 'names the branch');
    assert.match(bad.detail, /job "Bake loaves"/, 'names the failing job');
    assert.match(bad.detail, /Proof the dough/);
    assert.match(bad.detail, /h ago$/);
    assert.equal(bad.url, 'https://example.test/run/5');
    assert.equal(bad.outdated, undefined, 'the head is the failed commit, so it stays red');
    clearGhCache();
    write([{ ...failed, headSha: 'abc1234ffff' }], 'def5678aaaa');
    const moved = await readGhWorkflow({ type: 'gh-workflow', repo: 'bakery/oven', workflow: 'Bake' }, { gh: bin });
    assert.equal(moved.ok, null);
    assert.equal(moved.outdated, true);
    assert.equal(moved.url, 'https://example.test/run/5');
    assert.match(moved.detail, /^a later commit to main did not rebuild this \(it failed on abc1234: Proof the dough, job "Bake loaves", .* ago\)$/);
    clearGhCache();
    write([failed], "def5678'; exit 1; echo '");
    const noHead = await readGhWorkflow({ type: 'gh-workflow', repo: 'bakery/oven', workflow: 'Bake' }, { gh: bin });
    assert.equal(noHead.ok, false, 'an unreadable head keeps the row red');
    clearGhCache();
    write([{ ...failed, conclusion: 'success', databaseId: 6, displayTitle: 'Fix the dough' }]);
    const good = await readGhWorkflow({ type: 'gh-workflow', repo: 'bakery/oven', workflow: 'Bake' }, { gh: bin });
    assert.equal(good.ok, true, 'a later green run of the same workflow stays cleared');
  } finally { clearGhCache(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PRO186: sourceLine names a named source with its own state; an unnamed one keeps type: detail', async () => {
  const { sourceLine } = await import('../../shared/home-status-words.js');
  assert.equal(sourceLine({ type: 'json-file', detail: 'a.json "at"', ok: true }), 'json-file: a.json "at"');
  assert.equal(sourceLine({ type: 'json-file', name: 'Toast guard', detail: 'a.json "at"', ok: true }), 'Toast guard: ok · a.json "at"');
  assert.equal(sourceLine({ type: 'file-exists', name: 'Jam guard', detail: 'b.sh is missing', ok: false }), 'Jam guard: failed · b.sh is missing');
});

test('PRO214 guard: every health dot on the Map comes with words that open with its meaning, for every state', () => {
  const config = { groups: [{ id: 'kitchen', areas: [{ id: 'oven', parts: [{ id: 'dough' }] }] }] };
  for (const state of ['failed', 'off', 'late']) {
    const dots = boxHealth(config, [{ id: 'x', name: 'Oven job', usedBy: ['dough'], result: SAMPLES[state] }]);
    assert.ok(dots.size >= 3, 'the part, its area and its group each get a dot');
    for (const rec of dots.values()) assert.match(boxHealthWords(rec), /^(Red|Amber) dot: .*Oven job/, state);
  }
  const fine = boxHealth(config, [{ id: 'x', name: 'Oven job', usedBy: ['dough'], result: { ok: true, lastRun: ago(1) } }]);
  for (const rec of fine.values()) assert.match(boxHealthWords(rec), /^Green dot: all 1 fine\..*Oven job/);
});
