/**
 * home-status-words.js (PRO179; bug kind: unexplained-status): the plain-words reason behind every non-ok state Home
 * shows, and the running strip's count words. Pure (no DOM, no fs). A chip or count that says only "failed", "off",
 * "late", "unknown" or "8 idle" cannot be acted on, so each of these returns a sentence that names the cause and,
 * where known, since when; cli/test/home-status-words.test.js requires a non-empty reason for every such state.
 */

import { healthState, HEALTH_STATES, relTime } from './home-config-runs.js';

/** The fold line of one status source (PRO186): a named source shows its own state, an unnamed one keeps `type: detail`. */
export function sourceLine(s) {
  if (!s?.name) return `${s.type}: ${s.detail}`;
  return `${s.name}: ${HEALTH_STATES[healthState(s)].label} · ${s.detail}`;
}

/** The states that need a reason on the row (everything except ok and checking). */
export const REASON_STATES = ['failed', 'off', 'late', 'unknown', 'waiting', 'outdated', 'neverRun', 'unmonitored'];

const clip = (text, n = 140) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** The first source that says what is wrong, else the joined detail. */
function cause(res, pick) {
  const src = (res.sources || []).find(pick);
  return clip(String(src?.detail || res.detail || '').trim());
}

/** "since 3 h ago" style tail: when it last ran, or that it never has. */
function lastRan(res, now) {
  const t = relTime(res.lastRun, now);
  return t ? `It last ran ${t}.` : 'It has never run (the tracker has no record of a run).';
}

/**
 * One plain sentence for a non-ok state, '' for ok/checking.
 * failed: the last error and when; off: why it is not loaded and since when; late: how long it has been quiet;
 * unknown: what the tracker could not read; outdated: the later commit that did not rebuild it; neverRun: that nothing
 * has run it yet; waiting / unmonitored: the stated reason.
 */
export function reasonFor(res, now = Date.now()) {
  const state = healthState(res);
  if (!res) return '';
  if (state === 'failed') {
    const why = cause(res, s => s.ok === false);
    const when = relTime(res.lastRun, now); // the newest sign of life from any source, not the moment it failed
    return `Its last run failed${why ? `: ${why}` : ''}.${when ? ` Last sign of activity ${when}.` : ''}`.replace(/\.\.\s/, '. ');
  }
  if (state === 'off') {
    const why = cause(res, s => s.off);
    const notLoaded = /not loaded: launchd has no job (\S+)/.exec(why);
    const head = notLoaded ? `Not installed: launchd has no job ${notLoaded[1]}, so it never starts.` : `It is not running: ${why || 'its schedule is not loaded'}.`;
    return `${head} ${lastRan(res, now)}`;
  }
  if (state === 'late') {
    const quiet = res.lastRun ? `It has not run since ${relTime(res.lastRun, now)}` : 'It has never run';
    return `${quiet}, longer than the config allows${res.dueBy ? ` (it was due ${relTime(res.dueBy, now)})` : ''}.`;
  }
  if (state === 'unknown') {
    const why = cause(res, s => s.ok === null || s.ok === undefined);
    return `The tracker cannot tell if it works: ${why || 'its status source gave no answer'}.`;
  }
  if (state === 'waiting') return `It runs on time but is holding its work: ${res.waiting?.text || 'a stated hold'}.`;
  if (state === 'outdated') { // the chip already says "not rebuilt", so the sentence starts with the cause
    const why = cause(res, s => s.outdated) || 'a later commit did not run it again after it failed';
    return `${why[0].toUpperCase()}${why.slice(1)}.`;
  }
  if (state === 'ok' && res.kept) return `It could not be read just now; this reading is from ${res.kept}.`;
  if (state === 'neverRun') {
    if (res.sinceLogin) return 'It has not run since login.';
    const scope = cause(res, s => s.neverRun); // a workflow is only asked about one branch or event, so say which
    return `It has never run${scope ? `: ${scope}` : ''}.`;
  }
  if (state === 'unmonitored') return `Link only: ${res.reason || 'the config does not say why'}.`;
  return '';
}

/** The name and the reason for every row that needs a look (late, failed, off). */
export function problemList(rows = [], now = Date.now()) {
  const out = [];
  for (const r of rows) {
    const state = healthState(r.result);
    if (state === 'failed' || state === 'off' || state === 'late') out.push({ id: r.id, name: r.name, state, reason: reasonFor(r.result, now), ...(r.tickets ? { tickets: r.tickets } : {}) });
  }
  return out;
}

/** The "last run" cell when there is no time: plain words, never "never seen". */
export function noRunWords(res, state) {
  if (state === 'checking') return 'checking…';
  if (state === 'unmonitored') return 'link only';
  if (state === 'neverRun') return res.sinceLogin ? 'not run since login' : 'never run';
  if (!res.sources?.length) return 'no live status';
  if (res.note) return res.note;
  if (res.ok === true) return 'answering now';
  return state === 'off' ? 'never ran' : 'no run recorded yet';
}

/** The Home health line: the jobs by name with their state ("Cloud inbox is off · Backup failed"); at most 2, then "+N more". */
export function healthWords(problems = []) {
  const say = p => `${p.name} ${p.state === 'late' ? 'is late' : p.state === 'off' ? 'is off' : 'failed'}${p.kind === 'service' ? ' (service)' : ''}`;
  const order = { failed: 0, off: 1, late: 2 };
  const sorted = [...problems].sort((a, b) => order[a.state] - order[b.state]);
  const shown = sorted.slice(0, 2).map(say);
  if (sorted.length > 2) shown.push(`+${sorted.length - 2} more`);
  return shown.join(' · ');
}

// ===== the running strip =====

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Words for each count in the running strip; every one names its unit (PRO179: "8 idle" read as epics when it
 * counted tickets). `tickets` is the per-state ticket count, `sessions` the number of live sessions, `epics` the
 * quiet epics ({ idle, stale }).
 */
export function stripWords({ sessions = 0, tickets = {}, epics = {} }) {
  const parts = [];
  const live = (tickets.working || 0) + (tickets['waiting-ci'] || 0) + (tickets['waiting-you'] || 0);
  if (sessions || live) parts.push({ key: 'sessions', text: `${plural(sessions, 'session')} on ${plural(live, 'ticket')}` });
  const words = [
    ['working', n => `${plural(n, 'ticket')} being worked`],
    ['waiting-ci', n => `${plural(n, 'ticket')} waiting on CI`],
    ['waiting-you', n => `${plural(n, 'ticket')} waiting on you`],
    ['idle', n => `${plural(n, 'ticket')} with no session (only a worktree or recent commit)`],
  ];
  for (const [key, say] of words) if (tickets[key]) parts.push({ key, text: say(tickets[key]) });
  if (epics.idle) parts.push({ key: 'epics-idle', text: `${plural(epics.idle, 'epic')} in progress, nothing running` });
  if (epics.stale) parts.push({ key: 'epics-stale', text: `${plural(epics.stale, 'epic')} untouched for days` });
  return parts;
}

/** Every strip state, to guard that each has words (the guard test walks this). */
export const STRIP_STATES = ['working', 'waiting-ci', 'waiting-you', 'idle'];
