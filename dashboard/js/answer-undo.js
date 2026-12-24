// answer-undo.js — AGE430: an answer on a question card waits 10 s with an Undo before it is written.
// A DOM-free hold store: holdAnswer({ handle, label, commit }) keeps the answer pending (the card leaves and a bottom
// message says "Saved: <label>" with Undo, answer-toasts.js, AGE576), and only when the window ends, or the message is
// closed, does commit() run. Undo (button or Cmd/Ctrl+Z) drops it
// with nothing written. Leaving the page (pagehide, beforeunload, tab hidden) commits everything pending first, so a
// quick reload never loses an answer.
//
// The pending store is global and keyed by the card handle (the same card can show on two surfaces at once).
// Holding a second answer leaves the first one waiting, unless both touch one ticket: then the earlier commits
// first (its changes are in the state before the later one reads it). Commits run in hold order.

export const ANSWER_UNDO_MS = 10000;

/** @type {Map<string, {handle:string, label:string, commit:()=>void, ticketIds:string[], timer:any}>} */
const pending = new Map();
const listeners = new Set();
/** handle -> when its Undo was used, so the card that comes back can fade in. */
const undone = new Map();
/** handle -> Set<{ node, redraw }>: the cards drawn for it, so a hold / undo / commit redraws each surface. */
const cards = new Map();
let timers = { setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a) };
let onError = e => { try { console.error('answer-undo: commit failed', e); } catch { /* no console */ } };
let afterFlush = null;

/** Tests inject a fake { setTimeout, clearTimeout }. */
export function setAnswerTimer(t) { timers = t; }
/** Where a commit that throws is reported (the page shows a toast); the other pending answers still commit. */
export function setAnswerErrorHandler(fn) { onError = fn || onError; }
/** Called after a leave-the-page flush (the page starts its save at once). */
export function setAfterFlush(fn) { afterFlush = fn; }

/** The pending entry for a card handle, or null. */
export function pendingAnswer(handle) { return pending.get(handle) || null; }
/** How many answers are waiting. */
export function pendingCount() { return pending.size; }
/** Every answer that is waiting, oldest first. */
export function pendingEntries() { return [...pending.values()]; }
/** Was this answer undone a moment ago (its card is coming back)? */
export function justUndone(handle) { return Date.now() - (undone.get(handle) || 0) < 600; }
/** Subscribe to any hold / undo / commit: fn(handle, 'held' | 'undone' | 'committed'). Returns the unsubscribe function. */
export function onPendingChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** A drawn card registers itself so the page can redraw it when its pending state changes. */
export function registerCard(handle, node, redraw) {
  let set = cards.get(handle);
  if (!set) cards.set(handle, set = new Set());
  for (const c of set) if (c.node === node || c.node.isConnected === false) set.delete(c);
  set.add({ node, redraw });
}

function notify(handle, reason) {
  for (const fn of [...listeners]) { try { fn(handle, reason); } catch (e) { onError(e); } }
  const set = cards.get(handle);
  if (!set) return;
  for (const c of [...set]) {
    if (c.node.isConnected === false) { set.delete(c); continue; }
    try { c.redraw?.(); } catch (e) { onError(e); }
  }
}

function settle(handle, run) {
  const entry = pending.get(handle);
  if (!entry) return false;
  pending.delete(handle);
  timers.clearTimeout(entry.timer);
  if (run) { try { entry.commit(); } catch (e) { onError(e); } } else undone.set(handle, Date.now());
  notify(handle, run ? 'committed' : 'undone');
  return true;
}

/**
 * Hold an answer. `commit` must re-find its tickets in the current state when it runs (a data reload can replace
 * the task objects). `ticketIds` lists the tickets it touches: an earlier pending answer on any of them commits first.
 * Holding the same handle again commits the earlier hold first.
 */
export function holdAnswer({ handle, label, commit, ticketIds = [] }) {
  for (const [h, e] of [...pending]) {
    if (h === handle || e.ticketIds.some(id => ticketIds.includes(id))) settle(h, true);
  }
  const entry = { handle, label, commit, ticketIds, timer: null, at: Date.now() };
  entry.timer = timers.setTimeout(() => settle(handle, true), ANSWER_UNDO_MS);
  pending.set(handle, entry);
  notify(handle, 'held');
  return entry;
}

/** Drop a pending answer (the most recent when no handle is given): nothing is written. True when one was dropped. */
export function undoAnswer(handle) {
  const h = handle ?? [...pending.keys()].pop();
  return h === undefined ? false : settle(h, false);
}

/** Write one waiting answer now (the message's close button). */
export function commitAnswerNow(handle) { return settle(handle, true); }

/** Commit every pending answer now, in hold order. */
export function flushAnswers() {
  for (const h of [...pending.keys()]) settle(h, true);
}

/** Cmd/Ctrl+Z (no Shift/Alt), not typing in a field: undo the most recent pending answer. Pure: reads plain fields. */
export function isUndoKey(e) {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'z') return false;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return false;
  return pending.size > 0;
}

function leaving() {
  flushAnswers();
  try { afterFlush?.(); } catch { /* best effort while leaving */ }
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && window.addEventListener && document.addEventListener) {
  // Capture phase and stopPropagation: while an answer is pending this wins over any other Cmd+Z binding.
  document.addEventListener('keydown', (e) => {
    if (!isUndoKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    undoAnswer();
  }, true);
  window.addEventListener('pagehide', leaving);
  window.addEventListener('beforeunload', leaving);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leaving(); });
}
