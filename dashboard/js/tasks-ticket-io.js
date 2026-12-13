// tasks-ticket-io.js - PRO166: save only the tickets that changed (POST /api/tickets).
//
// The whole-tracker save sent about 19 MB twice per edit. This compares the state with the document the
// dashboard last loaded (or saved), ticket by ticket, and sends only the changed tickets, moves, removals
// and top-level keys (payload: shared/tasks-ticket-save.js). tasks-io.js falls back to the whole-tracker
// save when this returns { done: false }: a server that predates the route, a conflict only the
// whole-document merge can settle, or a section added, renamed or reordered.

import { loadTicketRow, serializeTicketRow, serializeTopLevel, normalizeTasksMeta } from './tasks-json.js';
import { normalizeTicketTypes } from './ticket-types.js';
import { buildTicketSave, isEmptyTicketSave, topOf } from '../../shared/tasks-ticket-save.js';
import { mergeTicket } from '../../shared/tasks-merge.js';
import { httpSaveTickets, getLastTaskContent, setLastTaskContent, getLastTaskEtag, setLastTaskEtag, setLastTaskRev, retag } from './http-loader.js';

const canonText = (row) => JSON.stringify(row);
// The base and a sent payload must never share objects with the state rows: screens edit `result` in place,
// which would change the base too, and the server would read the edit as "nothing changed".
const copy = (v) => JSON.parse(JSON.stringify(v));

/** The loaded document indexed for comparing: kept while the loaded text is the same string. */
let base = null; // { text, raw: Map, canon: Map, sections: [{ id, name, ids }], topRaw, topCanon }
let unsupported = false;

/** Tests: forget the cached base and whether the server has the route. */
export function resetTicketSave() { base = null; unsupported = false; }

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
  const topCanon = JSON.stringify(serializeTopLevel(normalizeTicketTypes(doc.ticketTypes), normalizeTasksMeta(doc.meta)));
  return { text, raw, canon, sections, topRaw: topOf(doc), topCanon };
}

function textOfBase() {
  const doc = { ...base.topRaw, sections: base.sections.map(s => ({ id: s.id, name: s.name, tasks: s.ids.filter(id => base.raw.has(id)).map(id => base.raw.get(id)) })) };
  return JSON.stringify(doc, null, 2) + '\n';
}

/** The canonical text the base holds for a ticket id (null: not in the loaded document). PRO168: tasks-full.js compares rows with it. */
export function baseCanonOf(id) {
  const text = getLastTaskContent();
  if (!text) return null;
  if (!base || base.text !== text) base = baseFromText(text);
  return base.canon.get(id) ?? null;
}

// PRO168: tickets that arrived in full for a stub the base holds. One place fills the base, and never while a
// save is in flight (the save writes the base back as the loaded text), so a fill cannot be overwritten by it.
let saving = false;
let pendingFill = [];

function applyFill(tickets) {
  const text = getLastTaskContent();
  if (!text || !tickets.length) return;
  if (!base || base.text !== text) base = baseFromText(text);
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
  if (!changed) return;
  base.text = textOfBase();
  setLastTaskContent(base.text);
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
  if (unsupported) return { done: false, why: 'unsupported' };
  const text = getLastTaskContent();
  if (!text) return { done: false, why: 'nothing loaded' };
  if (!base || base.text !== text) base = baseFromText(text);
  const local = localFromState(state);
  const diff = buildTicketSave(base, local);
  if (diff.fallback) return { done: false, why: diff.fallback };
  if (isEmptyTicketSave(diff.payload)) return { done: true, merged: false };
  diff.payload = copy(diff.payload);

  let res;
  try {
    res = await httpSaveTickets({ baseEtag: getLastTaskEtag(), ...diff.payload });
  } catch (e) {
    if (e.code === 'unsupported') { unsupported = true; return { done: false, why: 'unsupported' }; }
    if (e.code === 'conflict') return { done: false, why: 'conflict' };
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
    const stored = m ? m.ticket : c.next;
    base.raw.set(c.id, copy(stored));
    base.canon.set(c.id, canonText(serializeTicketRow(loadTicketRow(stored, ''))));
  }
  for (const r of diff.payload.removes) if (!(res.kept || []).includes(r.id)) { base.raw.delete(r.id); base.canon.delete(r.id); }
  base.sections = local.sections.map(s => ({ id: s.id, name: s.name, ids: s.rows.map(r => r.id) }));
  if (diff.payload.top) { base.topRaw = diff.payload.top.next; base.topCanon = JSON.stringify(diff.payload.top.next); }
  base.text = textOfBase();
  setLastTaskContent(base.text);
  // Clean: the server held exactly our base before the save, so it now holds exactly this document and the
  // next poll answers 304. Otherwise keep the old tag: the next poll fetches the store and applies it.
  if (res.clean) {
    setLastTaskEtag(retag(getLastTaskEtag(), res.etag));
    setLastTaskRev(res.rev);
  }
  return { done: true, merged: (res.merged || []).length > 0 || (res.kept || []).length > 0 };
}
