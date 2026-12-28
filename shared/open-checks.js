/**
 * shared/open-checks.js — PRO143: the Checks tab. Every ticket that still has a check (or a needs-tal
 * line) for Tal, with the same row shape as the Plan page's review queue. Pure (no fs, no DOM).
 */

import { flat, followUpsOf, hasNeedsTalLine, finishedWaitText, childIndex, descendantsOf, openDescendants } from './review.js';
import { LATER_TITLE } from './epic-ready.js';
import { openInterpretations } from './interpretations.js';
import { openAsks, groupAsks } from './asks.js';
import { computeRunPlan } from './run-plan.js';
import { unsentNotes } from './review-notes.js';
import { needsTalLinesByEpic } from './needs-tal-lines.js';
import { ticketEffort, isShortTicket, isShortSoundAsk, DECISION_KINDS } from './check-effort.js';
import { isStub, checkCounts, doneAtOf, shippedLine, checksEnteredAt } from './ticket-summary.js';

const CLOSED = new Set(['done', 'archive']);
const EPIC_DONE = new Set(['done', 'review', 'archive']);
const DAY_MS = 24 * 60 * 60 * 1000;

const isTicked = c => !!c && (!!c.checked || !!c.handedTo);
// "MAR110: " in front of a check an epic rolled up from its child.
const ROLLED_FROM = /^([A-Za-z]{1,8}\d+):\s/;
const isShortId = (byId, id) => isShortTicket(byId.get(id)?.task);

/**
 * PRO236: is something open on this row about a marketing short? Either the ticket is one, or an epic holds an
 * unticked check or needs-tal line rolled up from one (the short itself is Done by then and keeps none).
 */
function isAboutShort(task, unticked, lines, byId) {
  return isShortTicket(task)
    || unticked.some(c => !c.heldPr && isShortId(byId, ROLLED_FROM.exec(c.text || '')?.[1]))
    || lines.some(l => isShortId(byId, l.from));
}

const WAITS_SHOWN = 3;

/** Is the ticket, or anything above it, a "later" bucket? */
function isParked(task, byId) {
  const seen = new Set();
  for (let at = task; at && !seen.has(at.id); at = byId.get(at.parentId)?.task) {
    if (LATER_TITLE.test(String(at.title || ''))) return true;
    seen.add(at.id);
  }
  return false;
}

/**
 * PRO252: what still holds a finished row that is not in review: { waits, waitsTitle? }. `waitsTitle` carries every id
 * when the chip shows only the first few.
 */
function heldBy(doc, task, section, byId, index) {
  if (section === 'done') return { waits: 'Done' };
  if (isParked(task, byId)) return { waits: 'Parked for later' };
  const ids = openDescendants(doc, task.id, index).map(r => r.task.id);
  if (ids.length) {
    const more = ids.length - WAITS_SHOWN;
    return { waits: `Waits on ${ids.slice(0, WAITS_SHOWN).join(', ')}${more > 0 ? ` +${more}` : ''}`, ...(more > 0 ? { waitsTitle: `Waits on ${ids.join(', ')}` } : {}) };
  }
  if (descendantsOf(doc, task.id, index).length) return { waits: 'No open tickets left under it' };
  return { waits: section === 'in-progress' ? 'Still in progress' : 'Not started' };
}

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
  const index = childIndex(doc);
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
      ...ticketEffort({ checks: unticked, lines: taskLines, finished, short: isAboutShort(task, unticked, taskLines, sectionOf) }), // AGE472: kind + minutes
      epicOpen,
      fullyDone: inFinishedEpic({ task, section }, sectionOf),
      // PRO159: the chip on a finished row; '' when it waits on Tal after all (open ask or interpretation).
      ...(!finished ? {} : section !== 'review' ? heldBy(doc, task, section, sectionOf, index) : { waits: readings.has(task.id) ? '' : finishedWaitText(task) }),
    });
  }
  return rows.sort((a, b) => (a.enteredAt < b.enteredAt ? -1 : a.enteredAt > b.enteredAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** { tickets, open } for the page heading: ticket count and checks still to tick. */
export function checksPageCounts(rows) {
  return { tickets: rows.length, open: rows.reduce((n, r) => n + Math.max(0, r.checks.total - r.checks.done), 0) };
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
    const short = isShortId(byId, r.id);
    items.push({ ...r, key: r.id, type: 'check', ids: [r.id], lines: [], epicOpen: false, fullyDone: inFinishedEpic(byId.get(r.id), byId), kind: short ? 'short' : 'look', minutes: 1, ...(short ? { short } : {}) });
  }
  const askIds = new Set();
  for (const card of groupAsks(openAsks(doc))) {
    const kind = askKind(card);
    card.ids.forEach(id => askIds.add(id));
    const short = card.ids.some(id => isShortId(byId, id)) || isShortSoundAsk(card.text);
    items.push({
      ...(short ? { short } : {}),
      key: `ask:${card.members.map(m => `${m.id}#${m.key}`).join('+')}`,
      type: 'ask', id: card.ids[0], ids: card.ids,
      title: [...new Set(card.members.map(m => m.title))].join(' / '),
      enteredAt: card.at || '', kind, minutes: DECISION_MINUTES[kind], card,
    });
  }
  for (const i of openInterpretations(doc)) {
    items.push({ ...(isShortId(byId, i.id) ? { short: true } : {}), key: `interp:${i.id}#${i.key}`, type: 'interp', id: i.id, ids: [i.id], title: i.title, enteredAt: i.at || '', kind: 'reading', minutes: DECISION_MINUTES.reading, card: i });
  }
  for (const pk of p.picks || []) {
    if (pk.stage !== 'pick' || askIds.has(pk.id)) continue;
    items.push({ ...(isShortId(byId, pk.id) ? { short: true } : {}), key: `pick:${pk.id}`, type: 'pick', id: pk.id, ids: [pk.id], title: pk.title, enteredAt: '', kind: 'pick', minutes: DECISION_MINUTES.pick, pick: pk });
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
