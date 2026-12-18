/**
 * shared/tasks-ticket-save.js — save only the tickets that changed (PRO166).
 *
 * The dashboard used to POST the whole tracker (about 19 MB, twice: content and base) on every edit.
 * It now sends only what changed:
 *
 *   { baseEtag, changes: [{ id, base, next }], moves: [{ id, from, to, index }],
 *     removes: [{ id, base }], top?: { base, next }, sections?: { base: [{ id, name }], next: [{ id, name }] } }
 *
 *   - `base` is the ticket exactly as the dashboard loaded it (null for a new ticket), `next` the edited row.
 *   - `moves` place a ticket in a section at an index (`from` null for a new ticket). They come sorted by
 *     target index per section; the server takes every moved id out first, then inserts them in order,
 *     so a reorder ends in the dashboard's order.
 *   - `top` carries version/ticketTypes/meta when they changed.
 *   - `sections` (PRO197) carries the section list when one was added, renamed or reordered. The server
 *     adds new sections, takes a rename or the new order unless that changed on disk too (then the
 *     stored one stands), and never removes a section.
 *
 * Pure (no fs, no DOM): `buildTicketSave` runs in the dashboard, `applyTicketSave` in the server, both
 * in tests. The server writes the result through shared/tasks-files.js `writeTicketStore`.
 *
 * Archive stubs (PRO168): a ticket loaded as a one-line entry carries `stub: true`. A stub is never
 * written: an edited stub is always merged with the full ticket on disk (the merge keeps every field the
 * stub lacks), and `hasStubTicket` lets the whole-tracker save refuse a document holding one.
 */

import { mergeTicket, mergeTopLevel } from './tasks-merge.js';
import { summaryOf, withoutClosedFields } from './ticket-summary.js';

const TICKET_ID = /^[A-Z][A-Z0-9]{0,5}\d+$/;
const TOP_KEYS = ['version', 'ticketTypes', 'meta'];

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** True when any ticket in a parsed document is an archive stub (must never be saved whole). */
export function hasStubTicket(doc) {
  for (const section of doc?.sections || []) {
    for (const t of section.tasks || []) if (t && t.stub === true) return true;
  }
  return false;
}

/** The stored top-level keys of a document (no sections). */
export function topOf(doc) {
  const out = {};
  for (const k of TOP_KEYS) if (doc && doc[k] !== undefined) out[k] = doc[k];
  return out;
}

/** Positions of the longest increasing run in `seq` (numbers), as a Set of indexes into `seq`. */
function longestIncreasing(seq) {
  const tails = []; // index into seq of the smallest tail for each length
  const prev = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0; let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tails[mid]] < seq[i]) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const keep = new Set();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i !== -1; i = prev[i]) keep.add(i);
  return keep;
}

/**
 * The dashboard side: what changed between the loaded document and the current state.
 *
 * @param {object} base   { raw: Map id -> ticket as loaded, canon: Map id -> JSON of its canonical row,
 *                          sections: [{ id, name, ids: [...] }], topRaw, topCanon (JSON string) }
 * @param {object} local  { sections: [{ id, name, rows: [canonical row objects] }], top (canonical object) }
 * @returns {{ payload: object, changedIds: string[] } | { fallback: string }}
 *   `fallback` names why the state cannot be saved (a ticket without a valid id, a duplicate id).
 */
export function buildTicketSave(base, local) {
  const sameSections = base.sections.length === local.sections.length
    && base.sections.every((s, i) => s.id === local.sections[i].id && s.name === local.sections[i].name);

  const baseSectionOf = new Map();
  for (const s of base.sections) for (const id of s.ids) baseSectionOf.set(id, s.id);

  const changes = [];
  const moves = [];
  const seen = new Set();
  for (const s of local.sections) {
    const ids = [];
    for (const row of s.rows) {
      const id = row.id;
      if (typeof id !== 'string' || !TICKET_ID.test(id)) return { fallback: `ticket without a valid id (${JSON.stringify(id)})` };
      if (seen.has(id)) return { fallback: `duplicate ticket id ${id}` };
      seen.add(id);
      ids.push(id);
      const text = JSON.stringify(row);
      if (base.canon.get(id) !== text) changes.push({ id, base: base.raw.has(id) ? base.raw.get(id) : null, next: row });
    }
    // Section membership and order: tickets that came from elsewhere move in; of the ones that stayed,
    // those off the longest run already in order move too, so the fewest tickets move.
    const baseIds = base.sections.find(x => x.id === s.id)?.ids || [];
    const basePos = new Map(baseIds.map((id, i) => [id, i]));
    const stayed = ids.map((id, i) => ({ id, i })).filter(x => basePos.has(x.id));
    const keep = longestIncreasing(stayed.map(x => basePos.get(x.id)));
    const kept = new Set(stayed.filter((_, k) => keep.has(k)).map(x => x.id));
    ids.forEach((id, index) => {
      if (kept.has(id)) return;
      moves.push({ id, from: baseSectionOf.get(id) ?? null, to: s.id, index });
    });
  }
  const removes = [];
  for (const [id] of baseSectionOf) if (!seen.has(id)) removes.push({ id, base: base.raw.get(id) ?? null });

  const payload = { changes, moves, removes };
  if (JSON.stringify(local.top) !== base.topCanon) payload.top = { base: base.topRaw, next: local.top };
  if (!sameSections) {
    const named = (list) => list.map(x => ({ id: x.id, name: x.name }));
    payload.sections = { base: named(base.sections), next: named(local.sections) };
  }
  return { payload, changedIds: changes.map(c => c.id) };
}

/** True when a payload changes nothing. */
export function isEmptyTicketSave(payload) {
  return !payload.changes.length && !payload.moves.length && !payload.removes.length && !payload.top && !payload.sections;
}

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/**
 * The server side: apply a payload to the stored index and tickets. All or nothing: any conflict
 * returns `{ conflicts }` and nothing to write.
 *
 * @param {object} index      the stored index ({ ...top, sections: [{ ..., tasks: [ids] }] }), a fresh copy:
 *                            this function changes it in place
 * @param {(id) => object|null} getTicket  the stored ticket (a fresh object), null when missing
 * @returns {{ conflicts: object[] } | { index, writes: Map, deletes: string[], merged: object[], kept: string[], clean: boolean }}
 *   `clean` is false when anything on disk differed from the dashboard's base (a merge happened, a remote
 *   placement or removal stood), so the caller knows its copy is not the whole truth.
 */
/**
 * PRO197: add, rename and reorder sections from a `sections` op, in place. A rename or reorder made on disk
 * since the dashboard's base stands. Returns false when anything on disk differed from the base.
 */
function applySections(index, op) {
  const base = op && op.base;
  const next = op && op.next;
  const valid = (list) => Array.isArray(list) && list.every(x => x && typeof x.id === 'string' && x.id && typeof x.name === 'string');
  if (!valid(base) || !valid(next)) throw badRequest('sections must list { id, name } on both sides');
  if (!index.sections) index.sections = [];
  const sections = index.sections;
  const baseById = new Map(base.map(x => [x.id, x]));
  const before = sections.map(x => x.id);
  let clean = true;
  for (const s of next) {
    const cur = sections.find(x => x.id === s.id);
    const b = baseById.get(s.id);
    if (!cur) {
      if (b) { clean = false; continue; } // removed on disk: that stands
      sections.push({ id: s.id, name: s.name, tasks: [] });
      continue;
    }
    if (b && cur.name !== b.name) { if (cur.name !== s.name) clean = false; continue; } // renamed on disk
    if (cur.name !== s.name) cur.name = s.name;
  }
  // The dashboard's order, unless the order changed on disk since its base.
  const baseOrder = base.map(x => x.id).filter(id => before.includes(id));
  const diskOrder = before.filter(id => baseById.has(id));
  if (same(baseOrder, diskOrder)) {
    const rank = new Map(next.map((x, i) => [x.id, i]));
    const at = new Map(sections.map((x, i) => [x.id, i]));
    const key = (x) => (rank.has(x.id) ? rank.get(x.id) : next.length + at.get(x.id));
    sections.sort((a, b) => key(a) - key(b));
  } else {
    clean = false;
  }
  return clean;
}

export function applyTicketSave(index, getTicket, payload) {
  const { changes = [], moves = [], removes = [], top } = payload || {};
  if (!Array.isArray(changes) || !Array.isArray(moves) || !Array.isArray(removes)) throw badRequest('changes, moves and removes must be lists');
  const sectionsClean = payload && payload.sections ? applySections(index, payload.sections) : true;
  const sections = index.sections || [];
  const sectionOf = new Map();
  for (const s of sections) for (const id of s.tasks || []) sectionOf.set(id, s.id);

  const conflicts = [];
  const writes = new Map();
  const merged = [];
  const kept = [];
  const deletes = [];
  let clean = sectionsClean;
  const newIds = new Set();

  for (const c of changes) {
    const id = c && c.id;
    if (typeof id !== 'string' || !TICKET_ID.test(id)) throw badRequest(`invalid ticket id ${JSON.stringify(id)}`);
    if (!c.next || c.next.id !== id) throw badRequest(`change for ${id} has no matching next ticket`);
    const stub = c.next.stub === true;
    const current = sectionOf.has(id) ? getTicket(id) : null;
    if (c.base == null) {
      if (stub) throw badRequest(`${id} is an archive stub and cannot be created`);
      if (current) {
        if (!same(current, c.next)) conflicts.push({ id, reason: 'created elsewhere', current });
        continue;
      }
      newIds.add(id);
      writes.set(id, clone(c.next));
      continue;
    }
    if (!current) { conflicts.push({ id, reason: 'removed elsewhere', current: null }); continue; }
    if (stub && c.base.stub !== true) throw badRequest(`${id}: an archive stub must be saved against a stub base`);
    if (!stub && same(current, c.base)) { writes.set(id, clone(c.next)); continue; }
    // Changed on disk since the dashboard loaded it (or a stub, which always merges with the full ticket).
    const m = mergeTicket(c.base, c.next, current);
    delete m.stub;
    delete m.summary; // PRO200: a summary's computed fields are never stored
    writes.set(id, m);
    merged.push({ id, ticket: m });
    if (!stub) clean = false;
  }

  for (const r of removes) {
    const id = typeof r === 'string' ? r : r && r.id;
    if (typeof id !== 'string' || !sectionOf.has(id)) continue; // already gone
    const current = getTicket(id);
    // PRO200: a summary's base is compared as a summary of what is stored (else every removal of one was "changed elsewhere").
    const unchanged = r.base == null || !current || (r.base.stub === true ? same(withoutClosedFields(summaryOf(current, sectionOf.get(id))), withoutClosedFields(r.base)) : same(current, r.base));
    if (!unchanged) { kept.push(id); clean = false; continue; }
    deletes.push(id);
  }

  // Moves: take every applicable id out, then insert in the given order.
  const toInsert = [];
  for (const mv of moves) {
    const id = mv && mv.id;
    if (typeof id !== 'string') continue;
    const target = sections.find(s => s.id === mv.to);
    if (!target) { conflicts.push({ id, reason: `no section ${mv.to}`, current: null }); continue; }
    const cur = sectionOf.get(id) ?? null;
    if ((mv.from ?? null) !== cur) { clean = false; continue; } // moved or removed elsewhere: that placement stands
    toInsert.push({ id, target, index: mv.index });
  }
  for (const id of newIds) {
    if (!toInsert.some(x => x.id === id)) conflicts.push({ id, reason: 'new ticket has no section', current: null });
  }
  if (conflicts.length) return { conflicts };

  const gone = new Set([...deletes, ...toInsert.map(x => x.id)]);
  for (const s of sections) s.tasks = (s.tasks || []).filter(id => !gone.has(id));
  for (const { id, target, index: at } of toInsert) {
    const i = Math.max(0, Math.min(Number.isInteger(at) ? at : target.tasks.length, target.tasks.length));
    target.tasks.splice(i, 0, id);
  }

  if (top && typeof top === 'object') {
    const currentTop = topOf(index);
    const before = JSON.stringify(currentTop);
    if (!same(currentTop, top.base)) clean = false;
    const next = mergeTopLevel(top.base || {}, top.next || {}, currentTop, clone(currentTop));
    if (JSON.stringify(next) !== before) {
      for (const k of TOP_KEYS) if (next[k] === undefined) delete index[k]; else index[k] = next[k];
    }
  }

  const all = new Set();
  for (const s of sections) for (const id of s.tasks) {
    if (all.has(id)) throw badRequest(`duplicate ticket id ${id} after the save`);
    all.add(id);
  }
  for (const id of deletes) writes.delete(id);
  return { index, writes, deletes, merged, kept, clean };
}
