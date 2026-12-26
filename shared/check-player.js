/**
 * shared/check-player.js — PRO245: the queue of the Checks page's player: the look checks (a clip or a still), one at a
 * time. An entry is { ticketId, checkText }, never a task object or an index: other sessions write the tracker while
 * the player is open, so every action looks the ticket and the check up again. Pure (no fs, no DOM).
 */
import { openCheckEntries } from './check-entries.js';
import { kindOfCheck } from './check-effort.js';
import { checkListRows } from './check-list-rows.js';
import { openAsks, groupAsks } from './asks.js';

export const entryKey = e => `${e.ticketId}\n${e.checkText}`;

/**
 * Every look check that still waits for a first answer, in openCheckEntries order. Left out: one an open question
 * draws as its row (checkListRows), and one that already has a review note (a comment leaves the check unticked,
 * so the note is what says it was looked at).
 */
export function lookEntries(doc) {
  const asks = groupAsks(openAsks(doc));
  const plain = new Map(); // task -> the checks its list draws as checks
  const drawnPlain = (task) => {
    if (!plain.has(task)) {
      const rows = checkListRows({ taskId: task.id, checks: task.checks, asks });
      plain.set(task, new Set(rows.filter(r => r.type === 'check').map(r => r.check)));
    }
    return plain.get(task);
  };
  const seen = new Set();
  const out = [];
  for (const { task, check } of openCheckEntries(doc)) {
    if (kindOfCheck(check) !== 'look' || !drawnPlain(task).has(check)) continue;
    if ((task.reviewNotes || []).some(n => n && n.check === check.text)) continue;
    const entry = { ticketId: task.id, checkText: check.text };
    if (seen.has(entryKey(entry))) continue;
    seen.add(entryKey(entry));
    out.push(entry);
  }
  return out;
}

/**
 * The entries to play. `order` is the page's ticket ids, top to bottom (a ticket not in it goes last); `scope` is one
 * ticket id (that row's own checks) or null for everything; `skipped` holds the entryKeys skipped before, which go last.
 */
export function playQueue(doc, { order = [], scope = null, skipped = new Set() } = {}) {
  const at = new Map();
  order.forEach((id) => { if (!at.has(id)) at.set(id, at.size); });
  const rank = e => [skipped.has(entryKey(e)) ? 1 : 0, at.get(e.ticketId) ?? at.size];
  return lookEntries(doc)
    .filter(e => !scope || e.ticketId === scope)
    .map(e => ({ e, r: rank(e) }))
    .sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1])
    .map(x => x.e);
}

/** How many looks each ticket has waiting: Map ticket id -> count. */
export function lookCounts(doc) {
  const counts = new Map();
  for (const e of lookEntries(doc)) counts.set(e.ticketId, (counts.get(e.ticketId) || 0) + 1);
  return counts;
}
