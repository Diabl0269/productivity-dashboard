/**
 * shared/ticket-summary.js (PRO200): a ticket as a summary, and which tickets the page needs in full.
 *
 * The live slice (shared/tasks-slice.js) and the change feed (shared/tasks-files.js tasksChangesSince) send every
 * ticket as a summary except the "hot" ones the always-on screens read long fields of or write to (`holdsFull`).
 * A summary keeps `stub: true` (THE marker the save, the fill and the feed already know, PRO168), the short fields
 * the board, filters and rules read (`SUMMARY_KEYS`, copied verbatim), and a computed `summary` object holding what
 * the rules would otherwise read from the long fields. Every computed field comes from the same function the rule
 * runs on a full ticket (cli/test/ticket-summary.test.js checks the parity), and the rules read a stub through
 * small helpers that branch on `stub` (closedAtMs, shippedLine, doneAtOf, finishedMoveMs, checksEnteredAt here; isStubEpic / hasHowToCheck / needsComputerUseOf in
 * epic-ready.js; checkCounts / cardPreview / noticeOf below).
 *
 * Pure: no fs, no DOM, no clock (callers pass `now`).
 */

import { taskAsks, ASK_OPEN_SECTIONS } from './asks.js';
import { taskInterpretations } from './interpretations.js';
import { unsentNotes } from './review-notes.js';
import { isStubEpic, hasHowToCheck, needsComputerUseOf } from './epic-ready.js';
import { isDesignPick, isPickGate } from './pick-gate.js';

const DAY = 86400000;
/** = home-overview.js FINISHED_DAYS: the window of Home's "Finished lately", the Checks page's done rows and the lifecycle's Done stage. A ticket closed this recently carries the extra summary fields those read (`closedFields`). */
export const KEEP_CLOSED_DAYS = 7;
const SHIPPED_MAX = 200;
export const PREVIEW_MAX = 240;
const NOTICE_MAX = 170;

const SHIP_MOVES = new Set(['review', 'done']);
const CLOSED = new Set(['done', 'archive']);
const FINISHED = new Set(['done', 'archive', 'review']);
const PR_URL = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/;
const ms = v => { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : null; };

/** Copied onto a summary only when the ticket has them; `id`, `title` and `stub: true` always. All short. */
export const SUMMARY_KEYS = [
  'type', 'project', 'parentId', 'labels', 'updated', 'created', 'priority', 'checked', 'lane', 'model', 'reviewOf',
  'blockedBy', 'assignee', 'energy', 'dueDate', 'startDate', 'snoozeUntil', 'custom', 'waitingOn', 'blocked',
  'autoPriority', 'autoRank', 'estimateMinutes', 'loggedMinutes', 'color', 'subtasks', 'links', 'jiraKey', 'issueUrl',
  'recurrence', 'originalId',
];

export function isStub(t) { return !!t && t.stub === true; }

/** When a closed ticket last shipped or closed (ms): its last move into review or done, else its result's time; null when unknown. A summary carries it. */
export function closedAtMs(task) {
  const h = Array.isArray(task?.history) ? task.history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && SHIP_MOVES.has(h[i].to) && ms(h[i].at) !== null) return ms(h[i].at);
  const at = ms(task?.result?.at);
  if (at !== null) return at;
  return isStub(task) && Number.isFinite(task.summary?.closedAt) ? task.summary.closedAt : null;
}

/** First line of a result's shipped list, capped; a summary carries it (only for a ticket closed lately). */
export function shippedLine(t) {
  if (isStub(t)) return String(t.summary?.shipped || '');
  const line = Array.isArray(t?.result?.shipped) ? String(t.result.shipped[0] || '') : '';
  return line.length > SHIPPED_MAX ? line.slice(0, SHIPPED_MAX) : line;
}

/** ISO time of the newest history move into done, or ''. A summary carries it (only for a ticket closed lately). */
export function doneAtOf(t) {
  if (isStub(t)) return String(t.summary?.doneAt || '');
  const h = Array.isArray(t?.history) ? t.history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i]?.to === 'done') return String(h[i].at || '');
  return '';
}

/** ms of the newest column move into done or archive, or null. A summary carries it (only for a ticket closed lately). */
export function finishedMoveMs(t) {
  if (isStub(t)) return Number.isFinite(t.summary?.finishedMoveAt) ? t.summary.finishedMoveAt : null;
  const m = (Array.isArray(t?.history) ? t.history : []).filter(h => h && h.event === 'moved' && CLOSED.has(h.to)).map(h => ms(h.at)).filter(n => n !== null);
  return m.length ? Math.max(...m) : null;
}

/** When a ticket's checks were first added, else when its result came (the Checks page's "since"). A summary carries it. */
export function checksEnteredAt(t) {
  if (isStub(t)) return String(t.summary?.enteredAt || '');
  const checks = (Array.isArray(t?.checks) ? t.checks : []).filter(Boolean);
  return checks.map(c => c.addedAt || '').filter(Boolean).sort()[0] || t?.result?.at || '';
}

/** The card's note text: the description, or a summary's capped preview. */
export function cardPreview(t) {
  if (isStub(t)) return String(t.summary?.preview || '');
  return String(t?.description || '');
}

/** The capped preview the board card shows for a description. */
export function previewOf(description) {
  const d = String(description || '').trim();
  return d.length > PREVIEW_MAX ? `${d.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : d;
}

/** First "What you'll notice" sentence of a description, else its first line (the Plan page's hover line). */
export function noticeText(description) {
  const text = String(description || '');
  const m = /What you'll notice:\*{0,2}\s*([^\n]+)/i.exec(text);
  const line = m ? m[1] : text.split('\n').find(l => l.trim() && !l.startsWith('#')) || '';
  const clean = line.replace(/\*\*/g, '').trim();
  const out = clean.charAt(0).toUpperCase() + clean.slice(1);
  return out.length > NOTICE_MAX ? `${out.slice(0, NOTICE_MAX - 1).trimEnd()}…` : out;
}

/** The notice line of a ticket (a summary carries it). */
export function noticeOf(t) {
  return isStub(t) ? String(t.summary?.notice || '') : noticeText(t?.description);
}

/** Checks of a ticket: { total, done, open } (open: unticked and not handed to anyone). A summary carries the counts. */
export function checkCounts(t) {
  if (isStub(t)) {
    const s = t.summary || {};
    return { total: s.checksTotal || 0, done: (s.checksTotal || 0) - (s.checksUnticked || 0), open: s.checksOpen || 0 };
  }
  const checks = (Array.isArray(t?.checks) ? t.checks : []).filter(Boolean);
  return {
    total: checks.length,
    done: checks.filter(c => c.checked).length,
    open: checks.filter(c => !c.checked && !c.handedTo).length,
  };
}

/** How many review notes a ticket has (a summary carries the count). */
export function reviewNoteCount(t) {
  return isStub(t) ? (t.summary?.reviewNotes || 0) : (Array.isArray(t?.reviewNotes) ? t.reviewNotes.length : 0);
}

/** How long a ticket's description is (a summary carries it): a cheap "did it change" signal. */
export function descriptionLength(t) {
  return isStub(t) ? (t.summary?.descriptionLength || 0) : String(t?.description || '').length;
}

function openInterpretationCount(t) {
  const done = new Set((t?.resolvedAsks || []).filter(x => x && x.kind === 'interpretation').map(x => x.text));
  return taskInterpretations(t).filter(r => !done.has(r)).length;
}

/** The pull request URLs among a ticket's links (any host, the /pull/<n> form), in order. A closed summary carries them as `summary.prUrls` (its links are left out). */
export function prUrlsOf(t) {
  const out = (Array.isArray(t?.links) ? t.links : []).map(l => (typeof l === 'string' ? l : l?.url)).filter(u => typeof u === 'string' && /\/pull\/\d+/.test(u));
  if (isStub(t) && Array.isArray(t.summary?.prUrls)) for (const u of t.summary.prUrls) if (!out.includes(u)) out.push(u);
  return out;
}

/** The review notes a ticket filed as tickets, as { n, filed, at } (the lifecycle's Filed stage reads them off every ticket). A summary carries them as `summary.filedNotes`. */
export function filedNotesOf(t) {
  if (isStub(t)) return Array.isArray(t.summary?.filedNotes) ? t.summary.filedNotes : [];
  return (Array.isArray(t?.reviewNotes) ? t.reviewNotes : []).filter(x => x && x.state === 'filed' && x.filed).map(x => ({ n: x.n, filed: x.filed, at: x.at }));
}

function hasHeldPr(t) {
  return !!t?.heldPr?.pr || (Array.isArray(t?.checks) && t.checks.some(c => c?.heldPr?.pr));
}

/** True for a value a sparse summary leaves out: 0, false, '', null, undefined or an empty array. A reader treats a missing field as that default. */
const isEmptyValue = v => v === 0 || v === false || v === '' || v == null || (Array.isArray(v) && v.length === 0);

/**
 * The computed part of a summary. `t` is a full stored ticket. Sparse: a field that is 0, false, '', null or an
 * empty array is left out (every reader goes through a helper that defaults a missing field). In done or archive
 * (`sectionId`) the notice and the links are left out too (only `linksCount` and the PR urls stay): nothing reads them on a closed
 * ticket, which is no longer on the Plan page; a done card keeps its preview, an archive card has none (it never showed a description).
 */
export function summaryFields(t, sectionId, { now = Date.now(), keepDays = KEEP_CLOSED_DAYS } = {}) {
  const checks = (Array.isArray(t.checks) ? t.checks : []).filter(Boolean);
  const links = Array.isArray(t.links) ? t.links : [];
  const desc = String(t.description || '');
  const closed = CLOSED.has(sectionId);
  const all = {
    checksTotal: checks.length,
    checksUnticked: checks.filter(c => !c.checked).length,
    checksOpen: checks.filter(c => !c.checked && !c.handedTo).length,
    notesOpen: unsentNotes(t).length,
    reviewNotes: Array.isArray(t.reviewNotes) ? t.reviewNotes.length : 0,
    openAsks: taskAsks(t).length,
    openInterps: openInterpretationCount(t),
    hasDescription: desc.trim().length > 0,
    descriptionLength: desc.length,
    preview: sectionId === 'archive' ? '' : previewOf(desc), // an archived card shows no description (as before PRO200)
    notice: closed ? '' : noticeText(desc),
    hasHowToCheck: hasHowToCheck(t),
    needsComputerUse: needsComputerUseOf(t),
    unrefinedEpic: isStubEpic(t),
    closedAt: closedAtMs(t),
    linksCount: links.length,
    filedNotes: filedNotesOf(t),
    prUrls: closed ? prUrlsOf({ links }) : [], // the PR links a closed ticket's links are read for (Home Tickets' PR chip, an epic card's build note)
    hasHeldPr: hasHeldPr(t),
    hasDecisions: Array.isArray(t.decisions) && t.decisions.length > 0,
    ...(closed ? closedFields(t, now, keepDays) : {}),
  };
  const out = {};
  for (const [k, v] of Object.entries(all)) if (!isEmptyValue(v)) out[k] = v;
  return out;
}

/**
 * What the readers of recent closures need from a ticket closed within `keepDays` (Home's "Finished lately", the
 * Checks page's done rows, the lifecycle's Done stage); older closed tickets carry none of it.
 */
function closedFields(t, now, keepDays) {
  const cut = now - keepDays * DAY;
  const at = closedAtMs(t);
  const moved = finishedMoveMs(t);
  if (!((at !== null && at >= cut) || (moved !== null && moved >= cut))) return {};
  const hasChecks = (Array.isArray(t.checks) ? t.checks : []).some(Boolean);
  return { shipped: shippedLine(t), doneAt: doneAtOf(t), finishedMoveAt: moved, enteredAt: hasChecks ? checksEnteredAt(t) : '' };
}

const CLOSED_FIELDS = ['shipped', 'doneAt', 'finishedMoveAt', 'enteredAt'];
/** A summary without its recent-closure fields, which come and go with the clock: compare summaries through this. */
export function withoutClosedFields(stub) {
  if (!isStub(stub) || !stub.summary) return stub;
  const summary = { ...stub.summary };
  for (const k of CLOSED_FIELDS) delete summary[k];
  return { ...stub, summary };
}

/** A ticket as a summary (a new object; `t` is not changed). A summary passed in comes back as it is. `sectionId` is the section it sits in. */
export function summaryOf(t, sectionId, opts) {
  if (isStub(t)) return t;
  const closed = CLOSED.has(sectionId);
  const out = { id: t.id, title: t.title, stub: true };
  for (const k of SUMMARY_KEYS) {
    if (closed && k === 'links') continue; // only linksCount and summary.prUrls stay
    if (t[k] !== undefined && t[k] !== null) out[k] = t[k];
  }
  // Kept as stubOf always did: needs-tal lines feed the Plan page's Unverified rows (shared/needs-tal-lines.js).
  if (Array.isArray(t.result?.unverified) && t.result.unverified.length) out.result = { unverified: t.result.unverified };
  out.summary = summaryFields(t, sectionId, opts);
  return out;
}

/**
 * True when a ticket must reach the page in full: the screens that are always on read its long fields or write to
 * them. `sectionId` is the section it sits in; `underReview` is true when an ancestor is in review (reviewTag and the
 * build-freshness rollup read the checks, result and links of a review ticket's descendants); `epicOpen` is true when
 * its nearest epic sits in an ask-open section (shared/asks.js openAsks shows a child's ask while its epic is open).
 *   - in review or in progress (small and active), or under a review ticket
 *   - an open ask: on a ticket in an ask-open section (inbox, todo, in-progress, review) or under an epic in one;
 *     an open interpretation: on a ticket in an ask-open section (shared/interpretations.js reads no others)
 *   - any check on open work (none on a done or archived one), an unsent review note
 *   - a held PR on the ticket or on a check (held-pr-ui.js scans every section)
 *   - an open pick gate or design pick (the Plan page reads its links and decisions for the pick stage)
 *   - a ticket done within KEEP_CLOSED_DAYS with a check still to tick (the Checks page lists it as an open row)
 * A ticket closed lately otherwise travels as a summary carrying `shipped`, `doneAt`, `enteredAt` and `finishedMoveAt`
 * (closedFields): Finished lately, the Checks rows and the lifecycle read those, and a screen that opens one loads it in full.
 */
export function holdsFull(t, sectionId, { now = Date.now(), keepDays = KEEP_CLOSED_DAYS, underReview = false, epicOpen = false } = {}) {
  if (!t || isStub(t)) return false;
  // Archived descendants of a review ticket are merged history: they are not held.
  if (sectionId === 'review' || sectionId === 'in-progress' || (underReview && sectionId !== 'archive')) return true;
  const asksOpen = ASK_OPEN_SECTIONS.includes(sectionId);
  // Any check on open work (the Checks page lists ticked ones too). A closed ticket only while it is a Checks row
  // with something to tick: done within keepDays and an unticked, unhanded check.
  if (!CLOSED.has(sectionId) && (t.checks || []).some(Boolean)) return true;
  if (sectionId === 'done' && (t.checks || []).some(c => c && !c.checked && !c.handedTo)) {
    const at = closedAtMs(t);
    if (at !== null && at >= now - keepDays * DAY) return true;
  }
  if (unsentNotes(t).length) return true;
  if (hasHeldPr(t)) return true;
  if (taskAsks(t).some(a => asksOpen || (epicOpen && !a.legacy))) return true;
  if (asksOpen && openInterpretationCount(t)) return true;
  if (!FINISHED.has(sectionId) && (isPickGate(t) || isDesignPick(t))) return true;
  return false;
}

/**
 * Walks up from each of `ids` through `parentOf(id)` (the parent's id or null); `step(ancestorId)` answers true (a
 * hit: this ancestor settles it), false (no hit: stop) or undefined (keep going). Every ticket on a path shares the
 * answer found above it, so a shared ancestor is walked once. Returns the ids with a hit.
 */
function idsWithAncestorHit(ids, parentOf, step) {
  const memo = new Map(); // id -> the answer found above it
  const has = (id) => {
    const path = [];
    const seen = new Set([id]);
    let cur = parentOf(id);
    let hit = false;
    while (cur && !seen.has(cur)) {
      const r = step(cur);
      if (r !== undefined) { hit = r; break; }
      if (memo.has(cur)) { hit = memo.get(cur); break; }
      seen.add(cur);
      path.push(cur);
      cur = parentOf(cur);
    }
    for (const p of path) memo.set(p, hit);
    return hit;
  };
  const out = new Set();
  for (const id of ids) if (has(id)) out.add(id);
  return out;
}

/**
 * The ids of tickets with an ancestor in review. `sectionOf(id)` and `parentOf(id)` (the parent's id or null) read the
 * document; `ids` are the tickets to ask about.
 */
export function underReviewIds(ids, { sectionOf, parentOf }) {
  return idsWithAncestorHit(ids, parentOf, cur => (sectionOf(cur) === 'review' ? true : undefined));
}

/**
 * The ids of tickets whose nearest epic sits in an ask-open section (shared/asks.js epicSection: the walk stops at
 * the first epic; an unknown ancestor ends it). `typeOf(id)` is a ticket's type, or undefined when it is unknown.
 */
export function underOpenEpicIds(ids, { sectionOf, parentOf, typeOf }) {
  return idsWithAncestorHit(ids, parentOf, (cur) => {
    if (typeOf(cur) === undefined && sectionOf(cur) === undefined) return false;
    return typeOf(cur) === 'epic' ? ASK_OPEN_SECTIONS.includes(sectionOf(cur)) : undefined;
  });
}
