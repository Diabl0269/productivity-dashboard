/**
 * shared/open-checks.js — PRO143: the Checks tab. Every ticket that still has a check (or a needs-tal
 * line) for Tal, with the same row shape as the Plan page's review queue. Pure (no fs, no DOM).
 */

import { flat, followUpsOf, reviewQueue, hiddenAsFinished, hasNeedsTalLine, finishedWaitText } from './review.js';
import { openInterpretations } from './interpretations.js';
import { openAsks, groupAsks } from './asks.js';
import { computeRunPlan } from './run-plan.js';
import { unsentNotes } from './review-notes.js';
import { needsTalLinesByEpic } from './needs-tal-lines.js';
import { ticketEffort, DECISION_KINDS } from './check-effort.js';
import { isStub, checkCounts, doneAtOf, shippedLine, checksEnteredAt } from './ticket-summary.js';

const CLOSED = new Set(['done', 'archive']);
const EPIC_DONE = new Set(['done', 'review', 'archive']);
const DAY_MS = 24 * 60 * 60 * 1000;

const isTicked = c => !!c && (!!c.checked || !!c.handedTo);

const earliest = list => list.map(c => c.addedAt || '').filter(Boolean).sort()[0];

/**
 * PRO227: does a check row count as "fully done"? Its epic's section decides (an epic is its own; a ticket under no
 * epic uses its own section). `byId` maps id -> flat() entry. Not `epicOpen`, which looks only at the parent.
 */
export function inFinishedEpic(entry, byId) {
  const seen = new Set();
  for (let at = entry; at && !seen.has(at.task.id); at = byId.get(at.task.parentId)) {
    if (at.task.type === 'epic') return EPIC_DONE.has(at.section);
    seen.add(at.task.id);
  }
  return EPIC_DONE.has(entry.section);
}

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
    // PRO200: a ticket closed lately may be a summary (counts and the since-time instead of its checks).
    const stub = isStub(task);
    const checks = (task.checks || []).filter(Boolean);
    const counts = checkCounts(task);
    const taskLines = lines.get(task.id) || [];
    if (!counts.total && !taskLines.length) continue;
    if (CLOSED.has(section)) {
      if (hideAllTicked || section !== 'done' || !counts.total) continue;
      const at = Date.parse(doneAtOf(task));
      if (!Number.isFinite(at) || !Number.isFinite(nowMs) || nowMs - at > finishedDays * DAY_MS) continue;
    }
    const unticked = checks.filter(c => !isTicked(c));
    const finished = counts.open === 0 && taskLines.length === 0 && !(section === 'review' && hasNeedsTalLine(task));
    if (finished && hideAllTicked) continue;
    const parent = task.parentId ? sectionOf.get(task.parentId) : null;
    const epicOpen = !!parent && parent.task.type === 'epic' && !EPIC_DONE.has(parent.section);
    rows.push({
      id: task.id,
      title: task.title,
      project: task.project || null,
      parentId: task.parentId || null,
      reviewOf: task.reviewOf || null,
      enteredAt: stub ? checksEnteredAt(task) : earliest(unticked) || earliest(checks) || task.result?.at || '',
      checks: { done: counts.total - counts.open, total: counts.total + taskLines.length },
      lines: taskLines,
      notes: unsentNotes(task).length,
      result: stub ? (shippedLine(task) ? { shipped: [shippedLine(task)] } : null) : task.result || null,
      followUps: followUpsOf(doc, task.id),
      finished,
      ...ticketEffort({ checks: unticked, lines: taskLines, finished }), // AGE472: kind + minutes
      epicOpen,
      fullyDone: inFinishedEpic({ task, section }, sectionOf),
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

const DECISION_MINUTES = Object.fromEntries(DECISION_KINDS.map(k => [k.slug, k.minutes]));
const askKind = card => (card.kind === 'merge' || card.mergePr ? 'merge' : card.tag?.action === 'pick' ? 'pick' : 'question');

/**
 * AGE489: everything on the Checks page in one list, oldest first (empty enteredAt last, then key): check rows
 * (openCheckTickets, plus review tickets with nothing to tick), ask cards, readings and design picks. Lanes keeps
 * using openCheckTickets / needsYou unchanged.
 */
export function checksPageItems(doc, { hideAllTicked = true, now = new Date().toISOString(), plan = null } = {}) {
  const p = plan || computeRunPlan(doc);
  const items = openCheckTickets(doc, { hideAllTicked, now }).map(row => ({ ...row, key: row.id, type: 'check', ids: [row.id] }));
  const have = new Set(items.map(i => i.id));
  const byId = new Map(flat(doc).map(e => [e.task.id, e]));
  for (const r of p.review || []) {
    if (r.finished || have.has(r.id)) continue;
    have.add(r.id);
    items.push({ ...r, key: r.id, type: 'check', ids: [r.id], lines: [], epicOpen: false, fullyDone: inFinishedEpic(byId.get(r.id), byId), kind: 'look', minutes: 1 });
  }
  const askIds = new Set();
  for (const card of groupAsks(openAsks(doc))) {
    const kind = askKind(card);
    card.ids.forEach(id => askIds.add(id));
    items.push({
      key: `ask:${card.members.map(m => `${m.id}#${m.key}`).join('+')}`,
      type: 'ask', id: card.ids[0], ids: card.ids,
      title: [...new Set(card.members.map(m => m.title))].join(' / '),
      enteredAt: card.at || '', kind, minutes: DECISION_MINUTES[kind], card,
    });
  }
  for (const i of openInterpretations(doc)) {
    items.push({ key: `interp:${i.id}#${i.key}`, type: 'interp', id: i.id, ids: [i.id], title: i.title, enteredAt: i.at || '', kind: 'reading', minutes: DECISION_MINUTES.reading, card: i });
  }
  for (const pk of p.picks || []) {
    if (pk.stage !== 'pick' || askIds.has(pk.id)) continue;
    items.push({ key: `pick:${pk.id}`, type: 'pick', id: pk.id, ids: [pk.id], title: pk.title, enteredAt: '', kind: 'pick', minutes: DECISION_MINUTES.pick, pick: pk });
  }
  const last = s => (s === '' ? '\uffff' : s);
  return items.sort((a, b) => (last(a.enteredAt) < last(b.enteredAt) ? -1 : last(a.enteredAt) > last(b.enteredAt) ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** { items, decisions, open } for the Checks page heading. */
export function checksPageCount(items) {
  return {
    items: items.length,
    decisions: items.filter(i => i.type !== 'check').length,
    open: items.filter(i => i.type === 'check').reduce((n, r) => n + Math.max(0, r.checks.total - r.checks.done), 0),
  };
}
