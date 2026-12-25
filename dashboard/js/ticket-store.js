// ticket-store.js - PRO197: the one way views read and write tickets.
//
// The store owns `taskState.sections` / `taskState.tasks` (rows grouped by section, in order). Views read
// tickets with get / list / children / sections and change them with update / add / move / remove; each
// write marks the ticket changed, which schedules the per-ticket save (tasks-ticket-io.js). The change
// feed (http-loader.js) lands here as applyFeed, one ticket at a time, and a full load as replaceAll.
//
// While views still move over (PRO198, PRO199), rows stay the same objects in the same section arrays,
// so a view that still reads `taskState.tasks` sees exactly what the store holds. The guard test
// (cli/test/ticket-store-guard.test.js) counts those old-style reads and only lets the count fall.
//
// Rows returned by the read API are the live rows: read them, never change them; write through the store.

import { nextCardId } from '../../shared/card-id.js';
import { loadTicketRow, normalizeTasksMeta, serializeTasksJson } from './tasks-json.js';
import { normalizeTicketTypes } from './ticket-types.js';
import { ensureFull as ensureFullTickets, isStub, assignRowInPlace } from './tasks-full.js';
import { applyFeedToBase } from './tasks-ticket-io.js';
import { REVIEW_SECTION, REVIEW_SECTION_NAME } from '../../shared/review.js';
import { underReviewIds, underOpenEpicIds } from '../../shared/ticket-summary.js';
import { ASK_OPEN_SECTIONS } from '../../shared/asks.js';

/** The sections every tracker shows, in this order; other sections follow in the order the file has them. */
export const CANONICAL_SECTIONS = ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'];

let getState = () => null;
let changed = () => {};
const subscribers = new Set();

/** tasks-main.js wires the state and markChanged (late-bound, so this file never imports the view code). */
export function initTicketStore({ stateFn, changedFn }) {
  getState = stateFn;
  changed = changedFn || (() => {});
  index = new Map();
}

// ---- index: ticket id -> { row, section, pos } over the same row objects --------------------------------

let index = new Map();

function rebuild(st) {
  index = new Map();
  for (const s of st.sections) {
    const rows = st.tasks[s.id] || [];
    for (let pos = 0; pos < rows.length; pos++) {
      const row = rows[pos];
      if (row && row.taskId && !index.has(row.taskId)) index.set(row.taskId, { row, section: s.id, pos });
    }
  }
}

/** Where a ticket is now. A hit is checked in O(1); anything moved since (by any code) rebuilds the index. */
function locate(id) {
  const st = getState();
  if (!st || !id) return null;
  let hit = index.get(id);
  if (hit && st.tasks[hit.section]?.[hit.pos] === hit.row && hit.row.taskId === id) return hit;
  rebuild(st);
  hit = index.get(id);
  return hit || null;
}

function notify(ids) {
  const list = [...new Set(ids)].filter(Boolean);
  for (const fn of subscribers) {
    try { fn(list); } catch (e) { console.error('ticket-store subscriber', e); }
  }
}

function sectionName(id) {
  if (id === REVIEW_SECTION) return REVIEW_SECTION_NAME;
  return id.split('-').map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
}

/** Canonical sections first (made when missing), then the others in the order given. */
function orderSections(sections) {
  const byId = new Map(sections.map(s => [s.id, s]));
  const ordered = CANONICAL_SECTIONS.map(id => byId.get(id) || { id, name: sectionName(id) });
  for (const s of sections) if (!CANONICAL_SECTIONS.includes(s.id)) ordered.push(s);
  return ordered;
}

function ensureSection(st, id, name) {
  if (!st.sections.some(s => s.id === id)) {
    const next = orderSections([...st.sections, { id, name: name || sectionName(id) }]);
    st.sections.splice(0, st.sections.length, ...next);
  }
  if (!st.tasks[id]) st.tasks[id] = [];
  return st.tasks[id];
}

// ---- read API -------------------------------------------------------------------------------------------

/** The ticket's row (live; read only), or null. */
export function get(id) {
  return locate(id)?.row || null;
}

/** The section a ticket is in, or null. */
export function sectionOf(id) {
  return locate(id)?.section || null;
}

/**
 * Rows in section order. Every option narrows: `section` (an id), `parentId`, `project`, `filter(row, section)`.
 */
export function list({ section, parentId, project, filter } = {}) {
  const st = getState();
  if (!st) return [];
  const out = [];
  for (const s of st.sections) {
    if (section && s.id !== section) continue;
    for (const row of st.tasks[s.id] || []) {
      if (parentId !== undefined && (row.parentId || null) !== parentId) continue;
      if (project !== undefined && (row.project || null) !== project) continue;
      if (filter && !filter(row, s.id)) continue;
      out.push(row);
    }
  }
  return out;
}

/** The tickets whose parent is this one, in section order. */
export function children(id) {
  return list({ parentId: id });
}

/** The sections in order: [{ id, name }]. */
export function sections() {
  return (getState()?.sections || []).map(s => ({ id: s.id, name: s.name }));
}

/** True when the ticket is loaded in full (false for a summary or an unknown id). */
export function isFull(id) {
  const row = get(id);
  return !!row && !isStub(row);
}

/** Load these tickets in full when they are stubs. Resolves false when it could not. */
export function ensureFull(ids) {
  return ensureFullTickets(Array.isArray(ids) ? ids : [ids]);
}

/** `fn(changedIds)` runs after every store write and feed; returns the unsubscribe function. */
export function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

/**
 * The tickets in the tasks.json doc shape ({ meta, sections: [{ id, tasks }] }) that the shared rules read
 * (readiness, review queue, asks, checks, Home counts). Built from the store's rows, so it is a query and
 * never a second copy kept elsewhere. Summaries (PRO200) carry no long fields, only `summary` (their computed counts).
 */
export function doc() {
  const state = getState() || {};
  if (!state.meta) state.meta = {};
  return {
    meta: state.meta,
    sections: (state.sections || []).map(sec => ({
      id: sec.id,
      tasks: (state.tasks?.[sec.id] || []).filter(t => t.taskId).map(t => ({
        id: t.taskId,
        title: t.title,
        checked: !!t.checked,
        type: t.type,
        parentId: t.parentId,
        blockedBy: t.blockedBy || [],
        labels: t.labels || [],
        lane: t.lane || undefined,
        autoPriority: t.autoPriority || undefined,
        autoRank: t.autoRank == null ? undefined : t.autoRank,
        project: t.project || undefined,
        // Readiness inputs (shared/epic-ready.js).
        description: t.description || '',
        blocked: !!t.blocked,
        // Home > Tickets filters and query words (PRO148)
        assignee: t.assignee || undefined,
        model: t.model || undefined,
        priority: t.priority || undefined,
        energy: t.energy || undefined,
        dueDate: t.dueDate || undefined,
        snoozeUntil: t.snoozeUntil || undefined,
        custom: t.custom || undefined,
        // Review queue inputs (shared/review.js reads these).
        links: t.links || [],
        waitingOn: t.waitingOn || undefined,
        decisions: t.decisions || [],
        reviewOf: t.reviewOf || undefined,
        result: t.result || undefined,
        checks: t.checks || [],
        reviewNotes: t.reviewNotes || [],
        asks: t.asks || [],
        resolvedAsks: t.resolvedAsks || [],
        history: t.history || [],
        created: t.created || undefined,
        updated: t.updated || undefined,
        // PRO200: a summary row (no long fields) says so; the rules read its computed fields through the
        // stub-aware helpers in shared/ticket-summary.js and shared/epic-ready.js.
        stub: t.stub === true ? true : undefined,
        summary: t.stub === true && t.summary ? t.summary : undefined,
      })),
    })),
  };
}

/**
 * The rows grouped by section id, live. A bridge for the pure helpers in ticket-types.js / task-fields.js
 * (color, parent candidates, blocked-by) that still take that map; PRO198 gives them store queries.
 */
export function rowsBySection() {
  return getState()?.tasks || {};
}

/** The whole tracker as tasks.json text (backups, whole-file saves). */
export function serialize() {
  const st = getState();
  return serializeTasksJson(st.sections, st.tasks, st.ticketTypes, st.meta);
}

// ---- write API ------------------------------------------------------------------------------------------

const FIXED = new Set(['id', 'taskId', 'section']);

/** Change fields of a ticket. Returns the row, or null for an unknown id. */
export function update(id, patch) {
  const hit = locate(id);
  if (!hit) return null;
  for (const [k, v] of Object.entries(patch || {})) if (!FIXED.has(k)) hit.row[k] = v;
  changed(hit.row);
  notify([id]);
  return hit.row;
}

/** Put a new ticket row into a section (made when missing) at `index` (default: the top). */
export function add(row, { section = 'inbox', index: at = 0, sectionName: name } = {}) {
  const st = getState();
  if (!st || !row || !row.taskId) throw new Error('ticket-store add: a row with a taskId is needed');
  if (locate(row.taskId)) throw new Error(`ticket-store add: ${row.taskId} already exists`);
  if (row.id === undefined || row.id === null) row.id = nextCardId();
  row.section = section;
  const rows = ensureSection(st, section, name);
  rows.splice(Math.max(0, Math.min(at, rows.length)), 0, row);
  changed();
  notify([row.taskId]);
  return row;
}

/** Move a ticket to a section (made when missing) at `index` (default: the end). */
export function move(id, section, at) {
  const st = getState();
  const hit = locate(id);
  if (!st || !hit) return null;
  const from = st.tasks[hit.section];
  from.splice(from.indexOf(hit.row), 1);
  const rows = ensureSection(st, section);
  const i = Number.isInteger(at) ? Math.max(0, Math.min(at, rows.length)) : rows.length;
  rows.splice(i, 0, hit.row);
  hit.row.section = section;
  changed(hit.row);
  notify([id]);
  return hit.row;
}

/** Take a ticket out of the tracker. Returns the removed row, or null. */
export function remove(id) {
  const st = getState();
  const hit = locate(id);
  if (!st || !hit) return null;
  const rows = st.tasks[hit.section];
  rows.splice(rows.indexOf(hit.row), 1);
  index.delete(id);
  changed();
  notify([id]);
  return hit.row;
}

// ---- loading --------------------------------------------------------------------------------------------

/** A full load (loadTasksJson result) replaces everything: canonical sections first, each made when missing. */
export function replaceAll(result) {
  const st = getState();
  if (!st) return;
  st.sections.splice(0, st.sections.length, ...orderSections(result.sections || []));
  for (const key of Object.keys(st.tasks)) delete st.tasks[key];
  Object.assign(st.tasks, result.tasks || {});
  for (const s of st.sections) if (!st.tasks[s.id]) st.tasks[s.id] = [];
  st.ticketTypes = normalizeTicketTypes(result.ticketTypes);
  st.meta = normalizeTasksMeta(result.meta);
  rebuild(st);
  notify([...index.keys()]);
}

/**
 * Apply one change-feed answer ({ changed: [ticket], removed: [id], index?: stored index }) ticket by
 * ticket, into the rows and the save base. Rows stay the same objects (an open ticket window keeps its
 * nodes, PRO177). A stub never overwrites a full row; a full ticket replaces a stub. With an index, every
 * section takes the index's membership and order, and tickets the index no longer lists leave.
 * Returns the ids that changed.
 */
export function applyFeed(feed) {
  const st = getState();
  if (!st || !feed) return [];
  const { changed: tickets = [], removed = [], index: idx } = feed;
  applyFeedToBase(feed);
  rebuild(st);
  const touched = new Set();

  for (const id of removed) {
    const hit = index.get(id);
    if (!hit) continue;
    const rows = st.tasks[hit.section];
    rows.splice(rows.indexOf(hit.row), 1);
    index.delete(id);
    touched.add(id);
  }

  const incoming = new Map();
  for (const t of tickets) if (t && typeof t.id === 'string') incoming.set(t.id, t);

  if (idx) {
    if (idx.ticketTypes !== undefined) st.ticketTypes = normalizeTicketTypes(idx.ticketTypes);
    if (idx.meta !== undefined) st.meta = normalizeTasksMeta(idx.meta);
    const listed = new Set();
    const nextSections = [];
    for (const s of idx.sections || []) {
      const cur = st.sections.find(x => x.id === s.id);
      nextSections.push(cur ? { ...cur, name: s.name || cur.name } : { id: s.id, name: s.name || sectionName(s.id) });
    }
    for (const s of st.sections) if (!nextSections.some(x => x.id === s.id)) nextSections.push(s);
    st.sections.splice(0, st.sections.length, ...orderSections(nextSections));
    for (const s of idx.sections || []) {
      const rows = [];
      for (const id of s.tasks || []) {
        if (listed.has(id)) continue;
        const hit = index.get(id);
        if (hit) {
          if (hit.section !== s.id) { hit.row.section = s.id; touched.add(id); }
          rows.push(hit.row);
        } else if (incoming.has(id)) {
          rows.push(loadTicketRow(incoming.get(id), s.id));
          incoming.delete(id);
          touched.add(id);
        } else continue;
        listed.add(id);
      }
      const arr = st.tasks[s.id] || (st.tasks[s.id] = []);
      arr.splice(0, arr.length, ...rows);
    }
    // Sections the index does not list hold nothing; tickets it does not list are gone.
    const indexed = new Set((idx.sections || []).map(s => s.id));
    for (const s of st.sections) {
      if (!st.tasks[s.id]) st.tasks[s.id] = [];
      if (indexed.has(s.id)) continue;
      for (const row of st.tasks[s.id]) if (row.taskId) touched.add(row.taskId);
      st.tasks[s.id].length = 0;
    }
    rebuild(st);
  }

  for (const t of tickets) {
    if (!t || typeof t.id !== 'string' || !incoming.has(t.id)) continue;
    const hit = index.get(t.id);
    if (!hit) continue; // not placed anywhere (no index came): the next full load brings it
    if (t.stub === true && !isStub(hit.row)) continue;
    assignRowInPlace(hit.row, loadTicketRow(t, hit.section));
    touched.add(t.id);
  }

  const ids = [...touched];
  if (ids.length || idx) notify(ids);
  return ids;
}

/** PRO202: load every ticket still held as a summary (a backup, an id rename). Resolves false when it could not. */
export async function ensureAllFull() {
  const ids = list({ filter: row => isStub(row) && !!row.taskId }).map(row => row.taskId);
  return ids.length ? ensureFull(ids) : true;
}

/** True while any ticket is held as a summary. */
export function hasSummaries() {
  return list({ filter: row => isStub(row) }).length > 0;
}

/** PRO200: ids of the tickets held in full (the change feed asks for those in full, so an opened ticket stays current). */
export function fullIds() {
  return list({ filter: row => !isStub(row) && !!row.taskId }).map(row => row.taskId);
}

/**
 * PRO200: summaries with an ancestor in review. The review rules read a review ticket's descendants in full; the feed
 * re-sends only tickets that changed, so after a ticket moves into review its unchanged children are loaded here.
 */
export function stubsUnderReview() {
  const stubs = list({ filter: row => isStub(row) && !!row.taskId }).map(row => row.taskId);
  if (!stubs.length) return [];
  return [...underReviewIds(stubs, { sectionOf, parentOf: id => get(id)?.parentId || null })];
}

/**
 * PRO200: summaries holding an open ask or interpretation that the Plan page must now show: the ticket sits in an
 * ask-open section, or under an epic in one (an epic that moved from backlog or done into To do). Same reason as
 * stubsUnderReview: the feed re-sends only the epic, so its unchanged closed descendants are loaded here.
 */
export function stubsWithOpenAsks() {
  const stubs = list({ filter: row => isStub(row) && !!row.taskId && ((row.summary?.openAsks || 0) > 0 || (row.summary?.openInterps || 0) > 0) }).map(row => row.taskId);
  if (!stubs.length) return [];
  const underEpic = underOpenEpicIds(stubs, { sectionOf, parentOf: id => get(id)?.parentId || null, typeOf: id => get(id)?.type });
  return stubs.filter((id) => {
    const row = get(id);
    const own = ASK_OPEN_SECTIONS.includes(sectionOf(id));
    return (own && ((row.summary?.openAsks || 0) > 0 || (row.summary?.openInterps || 0) > 0)) || (underEpic.has(id) && (row.summary?.openAsks || 0) > 0);
  });
}

/** Tests: forget the index and subscribers. */
export function resetTicketStore() {
  index = new Map();
  subscribers.clear();
}
