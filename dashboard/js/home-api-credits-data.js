// home-api-credits-data.js — the one fetch of /api/home/api-credits that the Overview's Autorun card (settings)
// and "Runs on API credits" card (runs) share: one request in flight, an answer kept for 30 s, a save that
// updates both. The server owns the file (server/home/api-credits-route.js); rules are shared/api-credits.js.

const URL_BASE = '/api/home/api-credits';
export const CREDITS_REFRESH_MS = 30e3;

let model = null;
let loadedAt = 0;
let inflight = null;
const listeners = new Set();

async function answer(res) {
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.ok) return body;
  throw new Error(body?.error || `The server answered ${res.status}.`);
}

function publish(next) {
  model = next;
  loadedAt = Date.now();
  for (const fn of [...listeners]) {
    try { fn(model); } catch (e) { console.error('API credits listener failed:', e); }
  }
}

export const getCredits = () => model;
export const creditsAge = () => Date.now() - loadedAt;

/** Call `fn(model)` whenever a fresh answer arrives (a load or a save). Returns the way to stop. */
export function onCredits(fn) {
  listeners.add(fn);
  if (model) fn(model);
  return () => listeners.delete(fn);
}

/** Fetch now (a second call while one is out shares it). Rejects with the server's words. */
export function loadCredits() {
  if (!inflight) {
    inflight = fetch(URL_BASE, { cache: 'no-store' }).then(answer).then((m) => { publish(m); return m; }).finally(() => { inflight = null; });
  }
  return inflight;
}

/** Fetch only when the last answer is older than the refresh time. */
export function loadCreditsIfStale() {
  if (!inflight && creditsAge() > CREDITS_REFRESH_MS) loadCredits().catch(() => { /* the cards keep the last answer */ });
}

/** Save { enabled?, capUsd?, reserveUsd?, budgets? }; resolves with the new model (listeners get it too). */
export async function saveCredits(body) {
  const m = await answer(await fetch(URL_BASE, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  publish(m);
  return m;
}
