// tasks-ticket-io.js - PRO166: save only the tickets that changed (POST /api/tickets).
//
// The whole-tracker save sent about 19 MB twice per edit. This compares the state with the save base (what
// the server held when the dashboard last loaded, saved or heard from the change feed), ticket by ticket,
// and sends only the changed tickets, moves, removals, section changes and top-level keys (payload:
// shared/tasks-ticket-save.js).
//
// PRO197: this is the only ticket save over HTTP. Sections added, renamed or reordered travel in the
// payload; a conflict is settled ticket by ticket the way the whole-document merge settled it
// (settleConflicts) and the save retries. The base is kept per ticket and moves on with every save, fill
// and feed; it is built from text only on a whole load.

import { loadTicketRow, serializeTicketRow, serializeTopLevel, normalizeTasksMeta } from './tasks-json.js';
import { normalizeTicketTypes } from './ticket-types.js';
import { buildTicketSave, isEmptyTicketSave, topOf } from '../../shared/tasks-ticket-save.js';
import { mergeTicket, mergeTopLevel } from '../../shared/tasks-merge.js';
import {
  httpSaveTickets, getLoadedTaskContent, setBaseTextSource, noteBaseChanged, getLastTaskEtag, setLastTaskEtag, setLastTaskRev, retag,
} from './http-loader.js';

/** How many times a save that hit a conflict settles it and retries before it gives up. */
export const MAX_CONFLICT_RETRIES = 4;

const canonText = (row) => JSON.stringify(row);
// The base and a sent payload must never share objects with the state rows: screens edit `result` in place,
// which would change the base too, and the server would read the edit as "nothing changed".
const copy = (v) => JSON.parse(JSON.stringify(v));

/**
 * The save base, per ticket. Built from the loaded text when that text changes (a whole load); after that
 * saves, fills and the feed move it on in place (`moved`), and its text is made only when asked for.
 */
let base = null; // { loadedFrom, raw: Map, canon: Map, sections: [{ id, name, ids }], topRaw, topCanon, moved, text }

/** Tests: forget the cached base. */
export function resetTicketSave() { base = null; deferredFill = null; }

/** The base for the loaded text, rebuilt only when a whole load replaced that text. */
function syncBase() {
  const text = getLoadedTaskContent();
  if (!text) return null;
  if (!base || base.loadedFrom !== text) {
    base = baseFromText(text);
    // PRO200: fills that arrived before the base existed go in now, as if they had been applied eagerly.
    const queued = deferredFill && deferredFill.text === text ? deferredFill.tickets : [];
    deferredFill = null;
    fillNow(queued);
  }
  return base;
}

/** PRO200: is the save base built for the loaded text? (Opening a ticket must not be what builds it.) */
export function isBaseBuilt() {
  const text = getLoadedTaskContent();
  return !!text && !!base && base.loadedFrom === text;
}

function baseMoved() {
  base.moved = true;
  base.text = null;
  noteBaseChanged();
}

setBaseTextSource((loaded) => {
  if (deferredFill && deferredFill.text === loaded) syncBase(); // the text asked for must hold the waiting fills (rare: restore, whole-fetch poll)
  if (!base || base.loadedFrom !== loaded || !base.moved) return null;
  if (base.text === null) base.text = textOfBase();
  return base.text;
});

function baseFromText(text) {
  const doc = JSON.parse(text);
  const raw = new Map();
  const canon = new Map();
  const sections = (doc.sections || []).map((sec) => {
    const ids = [];
    for (const t of sec.tasks || []) {
      raw.set(t.id, t);
      canon.set(t.id, canonText(serializeTicketRow(loadTicketRow(t, sec.id))));
      ids.push(t.id);
    }
    return { id: sec.id, name: sec.name, ids };
  });
  return { loadedFrom: text, raw, canon, sections, topRaw: topOf(doc), topCanon: topCanonOf(doc), moved: false, text: null };
}

function topCanonOf(doc) {
  return JSON.stringify(serializeTopLevel(normalizeTicketTypes(doc.ticketTypes), normalizeTasksMeta(doc.meta)));
}

function setBaseTicket(id, ticket, sectionId) {
  base.raw.set(id, copy(ticket));
  base.canon.set(id, canonText(serializeTicketRow(loadTicketRow(ticket, sectionId || ''))));
}

function dropBaseTicket(id) {
  base.raw.delete(id);
  base.canon.delete(id);
  for (const s of base.sections) {
    const i = s.ids.indexOf(id);
    if (i !== -1) s.ids.splice(i, 1);
  }
}

function baseSectionOf(id) {
  for (const s of base.sections) if (s.ids.includes(id)) return s.id;
  return '';
}

function textOfBase() {
  const doc = { ...base.topRaw, sections: base.sections.map(s => ({ id: s.id, name: s.name, tasks: s.ids.filter(id => base.raw.has(id)).map(id => base.raw.get(id)) })) };
  return JSON.stringify(doc, null, 2) + '\n';
}

/** The canonical text the base holds for a ticket id (null: not in the loaded document). PRO168: tasks-full.js compares rows with it. */
export function baseCanonOf(id) {
  if (!syncBase()) return null;
  return base.canon.get(id) ?? null;
}

// PRO168: tickets that arrived in full for a stub the base holds. One place fills the base, and never while a
// save is in flight (the save writes the base back as the loaded text), so a fill cannot be overwritten by it.
let saving = false;
let pendingFill = [];

// PRO200: the base holds raw + canonical text for every ticket, so building it on the first ticket opened cost
// about 6 MB of heap on a 4,200-ticket tracker. While it is not built, fills wait here (only the tickets opened,
// tied to the loaded text they were fetched against) and syncBase applies them the moment it is built, so the
// base is the same as with eager fills. A whole load with new text drops them: the new text is the truth.
let deferredFill = null; // { text, tickets }

function applyFill(tickets) {
  if (!tickets.length) return;
  if (!isBaseBuilt()) {
    const text = getLoadedTaskContent();
    if (!text) return;
    if (!deferredFill || deferredFill.text !== text) deferredFill = { text, tickets: [] };
    deferredFill.tickets.push(...tickets.map(copy)); // a copy now: screens edit the rows' objects in place
    return;
  }
  fillNow(tickets);
}

function fillNow(tickets) {
  if (!tickets.length || !base) return;
  const sectionOf = new Map();
  for (const s of base.sections) for (const id of s.ids) sectionOf.set(id, s.id);
  let changed = false;
  for (const t of tickets) {
    const cur = base.raw.get(t.id);
    if (!cur || cur.stub !== true || t.stub === true) continue;
    base.raw.set(t.id, copy(t));
    base.canon.set(t.id, canonText(serializeTicketRow(loadTicketRow(t, sectionOf.get(t.id) || ''))));
    changed = true;
  }
  if (changed) baseMoved();
}

/**
 * PRO197: a change-feed answer moves the base on ticket by ticket (ticket-store.js applyFeed calls this
 * before it changes the rows). A stub never replaces a full ticket; a full ticket replaces a stub.
 */
export function applyFeedToBase({ changed = [], removed = [], index } = {}) {
  if (!syncBase()) return;
  for (const id of removed) dropBaseTicket(id);
  if (index) {
    base.sections = (index.sections || []).map(s => ({ id: s.id, name: s.name, ids: [...(s.tasks || [])] }));
    base.topRaw = topOf(index);
    base.topCanon = topCanonOf(index);
  }
  for (const t of changed) {
    if (!t || typeof t.id !== 'string') continue;
    const cur = base.raw.get(t.id);
    if (t.stub === true && cur && cur.stub !== true) continue;
    setBaseTicket(t.id, t, baseSectionOf(t.id));
  }
  baseMoved();
}

/** Put full tickets into the cached base where it holds their stubs (queued until an in-flight save ends). */
export function fillBase(tickets) {
  if (saving) { pendingFill.push(...tickets); return; }
  applyFill(tickets);
}

function localFromState(state) {
  return {
    sections: state.sections.map(s => ({ id: s.id, name: s.name, rows: (state.tasks[s.id] || []).map(t => serializeTicketRow(t)) })),
    top: serializeTopLevel(state.ticketTypes, state.meta),
  };
}

function findTask(state, id) {
  for (const s of state.sections) {
    const t = (state.tasks[s.id] || []).find(x => x.taskId === id);
    if (t) return { task: t, section: s.id };
  }
  return null;
}

/**
 * A 409: settle each conflict as the whole-document merge (shared/tasks-merge.js mergeTasksDocs) did, so
 * the retry can save. Returns false when one cannot be settled here.
 *   - removed elsewhere, edited here: kept, saved again as a new ticket.
 *   - created elsewhere under the same id: the two merge field by field; the stored placement stands.
 */
function settleConflicts(state, conflicts) {
  if (!Array.isArray(conflicts) || !conflicts.length) return false;
  for (const c of conflicts) {
    if (c.reason === 'removed elsewhere') { dropBaseTicket(c.id); continue; }
    if (c.reason === 'created elsewhere' && c.current) {
      const hit = findTask(state, c.id);
      if (hit) {
        const merged = mergeTicket(undefined, serializeTicketRow(hit.task), c.current);
        Object.assign(hit.task, { ...loadTicketRow(merged, hit.section), id: hit.task.id });
      }
      for (const s of base.sections) { const i = s.ids.indexOf(c.id); if (i !== -1) s.ids.splice(i, 1); }
      setBaseTicket(c.id, c.current, hit?.section);
      continue;
    }
    return false;
  }
  baseMoved();
  return true;
}

/**
 * Save the changed tickets. Resolves { done: true, merged } when saved (merged: something changed
 * elsewhere and was merged into the state), { done: false, why } when the whole-tracker save must run.
 * Throws on a network or server error, so the caller warns and retries as before.
 */
export async function saveChangedTickets(state) {
  saving = true;
  try {
    return await saveChanged(state);
  } finally {
    saving = false;
    const queued = pendingFill;
    pendingFill = [];
    applyFill(queued);
  }
}

async function saveChanged(state) {
  let settled = false;
  for (let attempt = 0; ; attempt++) {
    const out = await saveOnce(state);
    if (out.why !== 'conflict') return settled && out.done ? { ...out, merged: true } : out;
    if (attempt >= MAX_CONFLICT_RETRIES || !settleConflicts(state, out.conflicts)) return { done: false, why: 'conflict' };
    settled = true;
  }
}

async function saveOnce(state) {
  if (!syncBase()) return { done: false, why: 'nothing loaded' };
  const local = localFromState(state);
  const diff = buildTicketSave(base, local);
  if (diff.fallback) return { done: false, why: diff.fallback };
  if (isEmptyTicketSave(diff.payload)) return { done: true, merged: false };
  diff.payload = copy(diff.payload);

  let res;
  try {
    res = await httpSaveTickets({ baseEtag: getLastTaskEtag(), ...diff.payload });
  } catch (e) {
    if (e.code === 'unsupported') return { done: false, why: 'unsupported' };
    if (e.code === 'conflict') return { done: false, why: 'conflict', conflicts: e.conflicts };
    throw e;
  }

  // Merged tickets go back into the state; an edit made while the save was in flight is kept on top.
  const sent = new Map(diff.payload.changes.map(c => [c.id, c.next]));
  for (const { id, ticket } of res.merged || []) {
    const hit = findTask(state, id);
    if (!hit) continue;
    const now = serializeTicketRow(hit.task);
    const target = canonText(now) === canonText(sent.get(id)) ? ticket : mergeTicket(sent.get(id), now, ticket);
    Object.assign(hit.task, { ...loadTicketRow(target, hit.section), id: hit.task.id });
  }

  // The base is now what the server holds for every ticket this save wrote.
  for (const c of diff.payload.changes) {
    const m = (res.merged || []).find(x => x.id === c.id);
    setBaseTicket(c.id, m ? m.ticket : c.next, '');
  }
  for (const r of diff.payload.removes) if (!(res.kept || []).includes(r.id)) { base.raw.delete(r.id); base.canon.delete(r.id); }
  base.sections = local.sections.map(s => ({ id: s.id, name: s.name, ids: s.rows.map(r => r.id) }));
  if (diff.payload.top) {
    // PRO197: the server's top (merged when `ch` changed it meanwhile, e.g. a free note) comes back into the
    // state; a top-level edit made while the save was in flight is kept on top of it.
    const stored = res.top || diff.payload.top.next;
    const sentTop = diff.payload.top.next;
    const nowTop = serializeTopLevel(state.ticketTypes, state.meta);
    if (res.top && JSON.stringify(stored) !== JSON.stringify(sentTop)) {
      const target = JSON.stringify(nowTop) === JSON.stringify(sentTop) ? copy(stored) : mergeTopLevel(sentTop, nowTop, stored, copy(stored));
      if (target.ticketTypes !== undefined) state.ticketTypes = normalizeTicketTypes(target.ticketTypes);
      if (target.meta !== undefined) state.meta = normalizeTasksMeta(target.meta);
    }
    base.topRaw = copy(stored);
    base.topCanon = topCanonOf(stored);
  }
  baseMoved();
  // Clean: the server held exactly our base before the save, so it now holds exactly this document and the
  // next poll answers 304. Otherwise keep the old tag: the next poll fetches the store and applies it.
  if (res.clean) {
    setLastTaskEtag(retag(getLastTaskEtag(), res.etag));
    setLastTaskRev(res.rev);
  }
  return { done: true, merged: (res.merged || []).length > 0 || (res.kept || []).length > 0 };
}
