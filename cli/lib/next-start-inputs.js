/**
 * cli/lib/next-start-inputs.js: read everything shared/next-start.js needs from disk (read-only, no tasks lock,
 * safe in the long-running server): the tracker, $CH_HOME/autorun.json and autorun.off, the dispatcher's
 * tick.json (live runs and last tick, written by scripts/autorun/dispatch.mjs in the suite repo), the usage
 * meter (spend and percent of the week), the usage reading and the usage-limit hits from the metrics store.
 *   nextStartNow({ now?, overrides? }) -> computeNextStart result
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataRoot } from './io.js';
import { readRecords, metricsConfig } from './metrics-store.js';
import { readTasksDoc } from '../../shared/tasks-files.js';
import { normalizeTasksDoc } from './schema.js';
import { distinctHits } from '../../shared/plan-share.js';
import { reviewQueue } from '../../shared/review.js';
import { computeNextStart, DEFAULT_TICK_MIN } from '../../shared/next-start.js';
import { readUsageOverride } from './usage-override.js';

/**
 * The week's spend and limit in API dollars for the pace stop, so that spend / limit is the usage meter's
 * percent. Same rule as the dispatcher's weekLimitUSD (suite scripts/autorun/gates.mjs): the meter's percent
 * beats the calibrated limit (after an early reset the whole week's dollars say nothing about the percent),
 * and a real 0% with spend already this week reads as under 1% used.
 */
export function paceFromMeter(meter) {
  const pct = meter?.pctUsed, cost = meter?.costThisWeekUSD || 0, calibrated = meter?.weekUSD || null;
  if (!Number.isFinite(pct) || pct < 0 || !(cost > 0)) return { weekCostUSD: cost, weekUSD: calibrated };
  return { weekCostUSD: cost, weekUSD: pct > 0 ? cost / (pct / 100) : Math.max(calibrated || 0, cost * 200) };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** The dispatcher's state folder (AUTORUN_STATE_DIR overrides, as in dispatch.mjs). */
export function autorunStateDir() {
  return process.env.AUTORUN_STATE_DIR || path.join(os.homedir(), '.local/share/agentsynth-autorun');
}

/**
 * The dispatcher's tick.json as { at, intervalMin, liveEpics[] }, or null when it is missing, unreadable or
 * older than two intervals (then the dispatcher is not running, so nobody is live).
 */
export function readAutorunTick({ now = Date.now() } = {}) {
  const tick = readJson(path.join(autorunStateDir(), 'tick.json')) || {};
  const intervalMin = Number.isFinite(tick.intervalMin) && tick.intervalMin > 0 ? tick.intervalMin : DEFAULT_TICK_MIN;
  const lastTickMs = Number.isFinite(Date.parse(tick.at)) ? Date.parse(tick.at) : null;
  const fresh = lastTickMs !== null && now - lastTickMs < 2 * intervalMin * 60e3;
  if (!fresh) return null;
  return { at: tick.at, intervalMin, liveEpics: Array.isArray(tick.liveEpics) ? tick.liveEpics : [] };
}

/** Epics with a live automatic run, from the dispatcher's tick.json (see readAutorunTick). */
export function liveEpicsNow({ now = Date.now() } = {}) {
  return readAutorunTick({ now })?.liveEpics || [];
}

export async function nextStartNow({ now = Date.now(), overrides = {} } = {}) {
  const root = dataRoot();
  const doc = normalizeTasksDoc(readTasksDoc(root));
  const tick = readJson(path.join(autorunStateDir(), 'tick.json')) || {};
  const tickMin = Number.isFinite(tick.intervalMin) && tick.intervalMin > 0 ? tick.intervalMin : DEFAULT_TICK_MIN;
  const lastTickMs = Number.isFinite(Date.parse(tick.at)) ? Date.parse(tick.at) : null;
  // A tick file older than two intervals means the dispatcher is not running: its live list is stale.
  const fresh = lastTickMs !== null && now - lastTickMs < 2 * tickMin * 60e3;

  let pace = { weekCostUSD: 0, weekUSD: null };
  const weeklyReset = metricsConfig().weeklyReset;
  try {
    const { usageNow } = await import('./usage-live.js');
    pace = paceFromMeter(await usageNow({ now }));
  } catch { /* no metrics yet: no pace stop */ }

  let limitHits = [];
  try { limitHits = distinctHits(readRecords('sessions.jsonl')); } catch { /* none */ }

  return computeNextStart({
    doc,
    now,
    settings: readJson(path.join(root, 'autorun.json')) || {},
    off: fs.existsSync(path.join(root, 'autorun.off')),
    liveEpics: fresh && Array.isArray(tick.liveEpics) ? tick.liveEpics : [],
    manualBusy: fresh && Number.isFinite(tick.manualBusy) ? tick.manualBusy : 0,
    lastTickMs: fresh ? lastTickMs : null,
    tickGate: fresh && tick.gate && typeof tick.gate === 'object' ? tick.gate : null,
    tickMin,
    ...pace,
    usageReading: readUsageOverride(),
    weeklyReset,
    reviewCount: reviewQueue(doc).length,
    limitHits,
    ...overrides,
  });
}
