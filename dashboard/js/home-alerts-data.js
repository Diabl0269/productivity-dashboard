// home-alerts-data.js — the Alerts card's data side (MAR137): GET /api/home/alerts for one project, kept at module
// level so a remounted Overview paints at once from the last answer, and polled every 60 s while Home shows.
// Also the one-time load hold: how long the Overview's first paint may wait for the first answer. No DOM building.

const POLL_MS = 60e3;
const HOLD_MS = 600;

const state = { asked: null, body: null, failed: null, at: 0, loading: false };
const listeners = new Set();
let seq = 0;
let timer = null;
let deadline = null;

export const getAlertsState = () => state;

export function onAlerts(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const matches = project => state.asked !== null && (state.asked === project || (!!project && state.body?.project === project));

/** True when there is an answer (or a failure) for this project. */
export const answered = project => matches(project) && (!!state.body || !!state.failed);

async function load(project) {
  const my = ++seq;
  state.asked = project;
  state.loading = true;
  try {
    const res = await fetch(`/api/home/alerts${project ? `?project=${encodeURIComponent(project)}` : ''}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`The server answered ${res.status}.`);
    const body = await res.json();
    if (my !== seq) return;
    state.body = body;
    state.failed = null;
  } catch (e) {
    if (my !== seq) return;
    state.failed = e.message; // the last rows stay
  }
  state.loading = false;
  state.at = Date.now();
  for (const fn of [...listeners]) {
    try { fn(); } catch (e) { console.error('Home alerts listener failed:', e); }
  }
}

/** Fetch when the project changed or the last answer is a poll old; a project switch drops the old rows first. */
export function loadAlertsIfStale(project) {
  if (!matches(project)) {
    Object.assign(state, { body: null, failed: null });
    load(project);
  } else if (!state.loading && Date.now() - state.at >= POLL_MS) {
    load(project);
  }
}

export function startAlertsPolling() {
  if (timer) return;
  timer = setInterval(() => {
    if (document.visibilityState === 'visible' && document.getElementById('homeMain')?.offsetParent && state.asked !== null && !state.loading) load(state.asked);
  }, POLL_MS);
}

export function stopAlertsPolling() {
  clearInterval(timer);
  timer = null;
}

/** Ms the first paint may still wait for alerts; counted from the first ask of the page, so it is used up once. */
export function holdLeft() {
  if (deadline === null) deadline = Date.now() + HOLD_MS;
  return Math.max(0, deadline - Date.now());
}

/** The hold is over (answered, or the cap passed): never hold again on this page. */
export function endHold() { deadline = 0; }
