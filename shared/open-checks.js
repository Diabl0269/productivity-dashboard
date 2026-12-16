/**
 * shared/open-checks.js — PRO143: the Checks tab. Every ticket that still has a check (or a needs-tal
 * line) for Tal, with the same row shape as the Plan page's review queue. Pure (no fs, no DOM).
 */

import { flat, checkProgress, followUpsOf, reviewQueue, hiddenAsFinished, hasNeedsTalLine, finishedWaitText } from './review.js';
import { openInterpretations } from './interpretations.js';
import { unsentNotes } from './review-notes.js';
import { needsTalLinesByEpic } from './needs-tal-lines.js';
import { ticketEffort } from './check-effort.js';

const CLOSED = new Set(['done', 'archive']);
const EPIC_DONE = new Set(['done', 'review', 'archive']);
const DAY_MS = 24 * 60 * 60 * 1000;

const isTicked = c => !!c && (!!c.checked || !!c.handedTo);

/** ISO time of the newest history move into done, or ''. */
function doneAt(task) {
  const history = Array.isArray(task?.history) ? task.history : [];
  for (let i = history.length - 1; i >= 0; i--) if (history[i]?.to === 'done') return String(history[i].at || '');
  return '';
}

const earliest = list => list.map(c => c.addedAt || '').filter(Boolean).sort()[0];

/**
 * Tickets with an open check, oldest first. `finished: true` rows (every check ticked, no needs-tal
 * line, its own on a review ticket included) are dropped while `hideAllTicked`; with it off they show, plus tickets done within `finishedDays`.
 */
export function openCheckTickets(doc, { hideAllTicked = true, now = new Date().toISOString(), finishedDays = 7 } = {}) {
  const lines = needsTalLinesByEpic(doc);
  const readings = new Set(openInterpretations(doc).map(i => i.id));
  const nowMs = Date.parse(now);
  const rows = [];
  const all = flat(doc);
  const sectionOf = new Map(all.map(r => [r.task.id, r]));
  for (const { task, section } of all) {
    const checks = (task.checks || []).filter(Boolean);
    const taskLines = lines.get(task.id) || [];
    if (!checks.length && !taskLines.length) continue;
    if (CLOSED.has(section)) {
      if (hideAllTicked || section !== 'done' || !checks.length) continue;
      const at = Date.parse(doneAt(task));
      if (!Number.isFinite(at) || !Number.isFinite(nowMs) || nowMs - at > finishedDays * DAY_MS) continue;
    }
    const unticked = checks.filter(c => !isTicked(c));
    const finished = unticked.length === 0 && taskLines.length === 0 && !(section === 'review' && hasNeedsTalLine(task));
    if (finished && hideAllTicked) continue;
    const parent = task.parentId ? sectionOf.get(task.parentId) : null;
    const epicOpen = !!parent && parent.task.type === 'epic' && !EPIC_DONE.has(parent.section);
    const progress = checkProgress(task);
    const handed = checks.filter(c => !c.checked && c.handedTo).length;
    rows.push({
      id: task.id,
      title: task.title,
      project: task.project || null,
      parentId: task.parentId || null,
      reviewOf: task.reviewOf || null,
      enteredAt: earliest(unticked) || earliest(checks) || task.result?.at || '',
      checks: { done: progress.done + handed, total: progress.total + taskLines.length },
      lines: taskLines,
      notes: unsentNotes(task).length,
      result: task.result || null,
      followUps: followUpsOf(doc, task.id),
      finished,
      ...ticketEffort({ checks: unticked, lines: taskLines, finished }), // AGE472: kind + minutes
      epicOpen,
      // PRO159: the chip on a finished row; '' when it waits on Tal after all (open ask or interpretation).
      ...(finished ? { waits: section !== 'review' ? 'All ticked, waits for the notes run' : readings.has(task.id) ? '' : finishedWaitText(task) } : {}),
    });
  }
  return rows.sort((a, b) => (a.enteredAt < b.enteredAt ? -1 : a.enteredAt > b.enteredAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** { tickets, open } for the page heading: ticket count and checks still to tick. */
export function checksPageCounts(rows) {
  return { tickets: rows.length, open: rows.reduce((n, r) => n + Math.max(0, r.checks.total - r.checks.done), 0) };
}

/**
 * AGE306: how many finished tickets the For you list hides: every finished review ticket (the list's own
 * predicate, hiddenAsFinished) plus finished tickets outside the review section (done in the last 7 days).
 */
export function forYouFinishedCount(doc) {
  const rows = openCheckTickets(doc, { hideAllTicked: false }).filter(r => r.finished);
  const review = new Map(reviewQueue(doc).map(r => [r.id, r]));
  return rows.filter(r => !review.has(r.id)).length + [...review.values()].filter(r => hiddenAsFinished(r)).length;
}
