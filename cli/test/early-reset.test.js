/**
 * PRO244: an early limit reset. A usage reading newer than a recorded hit, under 100, lifts the hit for
 * `ch tasks next-start` and moves the usage meter's pace start to that hit. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { computeNextStart } from '../../shared/next-start.js';
import { distinctHits } from '../../shared/plan-share.js';
import { computeUsageMeter } from '../../shared/usage-meter.js';

const CH_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const HOUR = 3600e3;
const T = Date.parse;
const iso = ms => new Date(ms).toISOString();

const PLAIN = '## In plain words\n**What you\'ll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz';
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], description: PLAIN, ...extra });
const DOC = { version: 1, meta: {}, sections: [{ id: 'todo', name: 'todo', tasks: [
  task('E1', { type: 'epic', lane: 'a', description: '', labels: ['auto'] }), task('T1', { parentId: 'E1' })] }] };

// Thu 2026-11-12 10:00 UTC; the week started Tue 2026-11-10 11:00 UTC and ends Tue 2026-11-17 11:00 UTC.
const NOW = T('2026-11-12T10:00:00Z');
const RESET = T('2026-11-17T11:00:00Z');
const HIT_AT = T('2026-11-12T00:00:00Z'); // 10 hours before NOW
const hit = (kind, extra = {}) => ({ kind, atMs: HIT_AT, resetsAtMs: RESET, lostMin: null, ...extra });
const reading = (extra = {}) => ({ pct: 20, pct5h: 10, at: iso(NOW - HOUR), setAt: iso(NOW - HOUR), ...extra });
const line = input => computeNextStart({ doc: DOC, now: NOW, ...input }).line;

test('next-start ignores a weekly hit that a newer reading shows lifted', () => {
  assert.doesNotMatch(line({ limitHits: [hit('weekly')], usageReading: reading() }), /usage limit/);
  // A hand-set reading has setAt only.
  assert.doesNotMatch(line({ limitHits: [hit('weekly')], usageReading: { pct: 20, setAt: iso(NOW - HOUR) } }), /usage limit/);
});

test('next-start keeps a hit with no newer reading under 100', () => {
  for (const usageReading of [null, reading({ at: iso(HIT_AT - HOUR), setAt: iso(HIT_AT - HOUR) }), reading({ pct: 100 })]) {
    assert.match(line({ limitHits: [hit('weekly')], usageReading }), /weekly usage limit resets/);
  }
});

test('next-start: a session hit goes by the 5-hour percent, a weekly hit by the weekly one', () => {
  const session = [hit('session', { resetsAtMs: NOW + HOUR })];
  assert.match(line({ limitHits: session, usageReading: reading({ pct5h: 100 }) }), /session usage limit resets/);
  assert.match(line({ limitHits: session, usageReading: reading({ pct5h: undefined }) }), /session usage limit resets/);
  assert.doesNotMatch(line({ limitHits: session, usageReading: reading({ pct: 100, pct5h: 10 }) }), /usage limit/);
  assert.doesNotMatch(line({ limitHits: [hit('weekly')], usageReading: reading({ pct5h: 100 }) }), /usage limit/);
});

test('next-start: a second hit after the reading still holds, though it names the same reset', () => {
  const rec = at => ({ limitHits: [{ kind: 'weekly', at: iso(at), resetsAt: iso(RESET) }] });
  const limitHits = distinctHits([rec(HIT_AT), rec(NOW - 10 * 60e3)]);
  assert.match(line({ limitHits, usageReading: reading() }), /weekly usage limit resets/);
});

test('next-start: the dispatcher\'s limit gate still wins over a lifted hit', () => {
  const tickGate = { name: 'limit', until: iso(NOW + HOUR) };
  assert.match(line({ limitHits: [hit('weekly')], usageReading: reading(), tickGate }), /usage limit lifts/);
});

// ---- the meter's pace ----

const session = (at, extra = {}) => ({ sessionId: 's1', start: iso(at), end: iso(at), costUSD: 5, ...extra });
const meter = ({ hitAt = null, override = reading(), limitHit = null } = {}) => computeUsageMeter({
  sessions: [session(HIT_AT, hitAt ? { limitHits: [{ kind: 'weekly', at: iso(hitAt), resetsAt: iso(RESET) }] } : {})],
  nowMs: NOW, weekUSD: 1000, override, limitHit,
});

test('usage meter: after an early reset the pace counts from the last weekly hit', () => {
  const m = meter({ hitAt: HIT_AT, limitHit: hit('weekly') });
  const hoursLeft = (RESET - NOW) / HOUR; // 121
  assert.ok(Math.abs(m.pace.projectedPctAtReset - (m.pctUsed + (m.pctUsed / 10) * hoursLeft)) < 0.1, String(m.pace.projectedPctAtReset));
  assert.equal(m.limitHit, null, 'the old hit no longer shows as active');
  assert.match(m.limitHitNote, /reset early on/);
  assert.ok(T(m.pace.reachesLimitAt) > NOW && T(m.pace.reachesLimitAt) < RESET);
  // The percent and dollars are what they were.
  const plain = meter();
  assert.equal(m.pctUsed, plain.pctUsed);
  assert.equal(m.costThisWeekUSD, plain.costThisWeekUSD);
});

test('usage meter: a hit inside the last hour paces over at least one hour', () => {
  const m = meter({ hitAt: NOW - 10 * 60e3, override: reading({ pct: 1, at: iso(NOW - 60e3), setAt: iso(NOW - 60e3) }) });
  assert.ok(m.pace.projectedPctAtReset <= 123, String(m.pace.projectedPctAtReset));
  assert.match(m.limitHitNote, /reset early/);
});

test('usage meter: no early reset leaves the pace over the whole week', () => {
  const whole = m => Math.round(m.pctUsed * ((7 * 24) / 47) * 10) / 10; // 47 hours since Tue 11:00
  for (const m of [
    meter(),
    meter({ hitAt: T('2026-11-10T09:00:00Z') }), // last week's hit
    meter({ hitAt: NOW - 60e3 }), // the reading is older than the hit
    meter({ hitAt: HIT_AT, override: reading({ pct: 100 }) }),
    meter({ hitAt: HIT_AT, override: null }), // the percent is the whole week's estimate
  ]) {
    if (m.pctUsed === 0) continue;
    assert.equal(m.pace.projectedPctAtReset, whole(m));
    assert.equal(m.limitHitNote, null);
  }
});

// ---- ch tasks next-start on a throwaway CH_HOME ----

test('ch tasks next-start: after an early reset neither the old hit nor the pre-reset dollars hold it', () => {
  const now = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-early-reset-'));
  const started = new Date(now - 72 * HOUR); // the week began three days ago
  const at = now - 24 * HOUR;
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(DOC));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ metrics: { weeklyReset: { weekday: started.getUTCDay(), utcHour: started.getUTCHours() } } }));
  fs.mkdirSync(path.join(dir, 'metrics'));
  // $900 spent before the hit calibrates the limit; $900 more since makes the week's dollars 200% of it.
  const rec = (id, t, extra = {}) => JSON.stringify({ sessionId: id, key: id, start: iso(t), end: iso(t), costUSD: 900, costByHour: { [Math.floor(t / HOUR)]: 900 }, ...extra });
  fs.writeFileSync(path.join(dir, 'metrics', 'sessions.jsonl'), [
    rec('a', at - HOUR, { limitHits: [{ kind: 'weekly', at: iso(at), resetsAt: iso(now + 96 * HOUR) }] }),
    rec('b', now - 2 * HOUR),
  ].join('\n') + '\n');
  const run = () => spawnSync(process.execPath, [CH_SCRIPT, 'tasks', 'next-start'], {
    encoding: 'utf8', env: { ...process.env, CH_HOME: dir, AUTORUN_STATE_DIR: path.join(dir, 'state') },
  }).stdout;
  assert.match(run(), /weekly usage limit resets/);
  fs.writeFileSync(path.join(dir, 'metrics', 'usage-override.json'), JSON.stringify({ pct: 20, setAt: iso(now - 60e3) }));
  assert.match(run(), /^Next start: E1 \(Task E1\) at /);
});

test('a reading written just after the command took its clock still counts; one far ahead does not', () => {
  const at = ms => ({ at: iso(NOW + ms), setAt: iso(NOW + ms) });
  const holds = r => /usage limit resets/.test(line({ limitHits: [hit('weekly')], usageReading: r }));
  assert.equal(holds(reading(at(2000))), false);
  assert.equal(holds(reading(at(5 * 60e3))), true);
  const pct = r => computeUsageMeter({ nowMs: NOW, override: r }).pctUsed;
  assert.equal(pct(reading(at(2000))), 20);
  assert.equal(pct(reading(at(5 * 60e3))), null);
});
