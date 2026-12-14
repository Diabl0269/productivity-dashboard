/**
 * PRO179 guard for the bug kind "unexplained-status": every non-ok state Home shows (failed, off, late, unknown,
 * waiting, not monitored, and each running-strip state) must come with a plain reason string, and every strip count
 * must name its unit. Synthetic bakery data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { healthState, HEALTH_STATES } from '../../shared/home-config-runs.js';
import { reasonFor, problemList, healthWords, noRunWords, stripWords, REASON_STATES, STRIP_STATES } from '../../shared/home-status-words.js';

const NOW = Date.parse('2026-12-14T12:00:00Z');
const ago = min => new Date(NOW - min * 60e3).toISOString();

const SAMPLES = {
  failed: { ok: false, late: false, lastRun: ago(180), detail: 'oven exit code 3', sources: [{ type: 'launchctl', ok: false, detail: 'last exit code 3' }] },
  off: { ok: null, late: false, off: true, lastRun: null, detail: 'not loaded: launchd has no job local.bakery.oven', sources: [{ type: 'launchctl', off: true, ok: null, detail: 'not loaded: launchd has no job local.bakery.oven' }] },
  late: { ok: true, late: true, lastRun: ago(3000), dueBy: ago(60), detail: 'old', sources: [{ type: 'json-file', detail: 'old' }] },
  unknown: { ok: null, late: false, lastRun: null, detail: 'oven.json has no time in "state"', sources: [{ type: 'json-file', ok: null, detail: 'oven.json has no time in "state"' }] },
  waiting: { ok: true, late: false, lastRun: ago(5), waiting: { text: 'flour limit until 14:00' }, detail: 'x', sources: [] },
  unmonitored: { ok: null, late: false, notMonitored: true, reason: 'runs by hand', detail: 'x', sources: [] },
};

test('every non-ok state has a plain, non-empty reason (the guard)', () => {
  for (const state of REASON_STATES) {
    assert.equal(healthState(SAMPLES[state]), state, `sample for ${state} must really be ${state}`);
    const why = reasonFor(SAMPLES[state], NOW);
    assert.ok(why.length > 15, `${state} has no reason`);
    assert.match(why, /\.$/, `${state} reason should be a sentence`);
  }
  // every problem state of the shared table is covered by REASON_STATES
  for (const [state, def] of Object.entries(HEALTH_STATES)) if (def.problem) assert.ok(REASON_STATES.includes(state), `${state} is a problem state without a reason`);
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
