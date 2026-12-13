/**
 * shared/tasks-merge.js — three-way merge of the tasks document.
 *
 * The dashboard saves with the text it loaded as `base`. When a `ch` write from another
 * session landed since (the server answers 409 with the file as it is now), the edits made
 * in the dashboard must not be lost and must not overwrite the other write:
 *
 *   mergeTasksDocs(base, local, current)  ->  merged document
 *
 * Per ticket:
 *   - changed only locally -> local; only remotely -> current; added on either side -> kept
 *   - a ticket removed on one side is removed only if the other side did not change it
 *   - the section comes from whichever side moved it (both moved: current)
 *   - changed on both sides: start from current; `reviewNotes` are unioned by `n` (a note
 *     whose state is not `new` beats one that is; two different notes added with the same
 *     `n` keep both, the local one renumbered to the next free n); `checks` are merged by
 *     text (ticked when the side that changed it ticked it); `history` is unioned; every
 *     `asks` merge by `n` like notes (an ask no longer `open` wins), `resolvedAsks` and `decisions`
 *     are unioned; every other field comes from current unless only local changed it.
 * Top-level keys other than `sections` (meta, ticketTypes, version) follow the same
 * "local only changed it -> local, else current" rule. When both changed `meta`, it is merged key by
 * key and `meta.freeNotes` (PRO121) is unioned by `n` like `reviewNotes`.
 *
 * Pure (no fs, no DOM). All three arguments are parsed documents ({ sections: [...] }).
 */

import { waitsOnTal } from './asks.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function indexDoc(doc) {
  const map = new Map();
  for (const section of doc?.sections || []) {
    for (const task of section.tasks || []) {
      if (task && typeof task.id === 'string') map.set(task.id, { task, section: section.id });
    }
  }
  return map;
}

function sectionOrder(doc, sectionId) {
  const s = (doc?.sections || []).find(x => x.id === sectionId);
  return (s?.tasks || []).map(t => t.id);
}

/** Merge two lists of keyed items (checks by text). */
function mergeChecks(b, l, c) {
  const key = (x) => String(x?.text ?? '').trim();
  const by = (list) => new Map((list || []).filter(Boolean).map(x => [key(x), x]));
  const bm = by(b); const lm = by(l); const cm = by(c);
  const out = [];
  const seen = new Set();
  const add = (k) => {
    if (seen.has(k)) return;
    seen.add(k);
    const bi = bm.get(k); const li = lm.get(k); const ci = cm.get(k);
    if (li && ci) {
      const m = clone(ci);
      const lChanged = !!li.checked !== !!bi?.checked;
      const cChanged = !!ci.checked !== !!bi?.checked;
      if (lChanged && cChanged) m.checked = !!(li.checked || ci.checked);
      else if (lChanged) m.checked = !!li.checked;
      else m.checked = !!ci.checked;
      // PRO90: a tick a linked question made keeps its note when the other side ticked it first.
      if (m.checked && !m.checkedNote && li.checkedNote) { m.checkedNote = li.checkedNote; if (li.checkedAt) m.checkedAt = li.checkedAt; }
      out.push(m);
    } else if (li) {
      // Gone from current: drop it only when the other side removed it and we did not touch it.
      if (bi && same(bi, li)) return;
      out.push(clone(li));
    } else if (ci) {
      if (bi && same(bi, ci)) return; // removed locally, untouched remotely
      out.push(clone(ci));
    }
  };
  for (const x of c || []) if (x) add(key(x));
  for (const x of l || []) if (x) add(key(x));
  return out;
}

/** Union review notes (or asks, fresh = 'open') by n. */
function mergeNotes(b, l, c, fresh = 'new') {
  const bm = new Map((b || []).filter(Boolean).map(x => [x.n, x]));
  const out = [];
  const used = new Set();
  for (const x of c || []) if (x) { out.push(clone(x)); used.add(x.n); }
  let next = [...(b || []), ...(l || []), ...(c || [])].reduce((m, x) => Math.max(m, Number(x?.n) || 0), 0) + 1;
  for (const ln of l || []) {
    if (!ln) continue;
    const idx = out.findIndex(x => x.n === ln.n);
    if (idx === -1) { out.push(clone(ln)); used.add(ln.n); continue; }
    const cn = out[idx];
    const bn = bm.get(ln.n);
    if (!bn) {
      // Added on both sides with the same n.
      if (same(cn, ln)) continue;
      if (cn.at === ln.at && cn.text === ln.text) {
        if (cn.state === fresh && ln.state !== fresh) out[idx] = clone(ln);
        continue;
      }
      const moved = { ...clone(ln), n: next++ };
      out.push(moved);
      continue;
    }
    // In all three: the one that moved on from `new` wins, else whichever changed.
    if (cn.state === fresh && ln.state !== fresh) out[idx] = clone(ln);
    else if (cn.state !== fresh && ln.state === fresh) { /* current wins */ }
    else if (same(cn, bn) && !same(ln, bn)) out[idx] = clone(ln);
  }
  return out;
}

function mergeHistory(l, c) {
  const rows = [];
  const seen = new Set();
  for (const h of [...(c || []), ...(l || [])]) {
    const k = JSON.stringify(h);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push(h);
  }
  return rows.sort((a, b) => String(a?.at || '').localeCompare(String(b?.at || '')));
}

// Lists merged item by item when both sides changed a ticket (the rest: current wins unless only local changed).
const UNIONED = new Set(['reviewNotes', 'checks', 'history', 'asks', 'resolvedAsks', 'decisions']);

/** Both sides changed the ticket: start from current, bring in what only local changed. */
export function mergeTicket(b, l, c) {
  const base = b || {};
  const m = clone(c);
  const keys = new Set([...Object.keys(l), ...Object.keys(base)]);
  for (const k of keys) {
    if (UNIONED.has(k)) continue;
    if (same(l[k], base[k])) continue; // local did not change it
    if (!same(c[k], base[k])) continue; // remote changed it too: current wins
    if (l[k] === undefined) delete m[k]; else m[k] = clone(l[k]);
  }
  if (l.reviewNotes || c.reviewNotes || base.reviewNotes) {
    const notes = mergeNotes(base.reviewNotes, l.reviewNotes, c.reviewNotes);
    if (notes.length) m.reviewNotes = notes; else delete m.reviewNotes;
  }
  if (l.checks || c.checks || base.checks) {
    const checks = mergeChecks(base.checks, l.checks, c.checks);
    if (checks.length || c.checks || l.checks) m.checks = checks;
  }
  if (l.history || c.history) {
    m.history = mergeHistory(l.history, c.history);
    if (!m.history.length) delete m.history;
  }
  // PRO73: an ask answered on the Plan page while a session added another (or a decision) keeps both.
  if (l.asks || c.asks || base.asks) {
    const asks = mergeNotes(base.asks, l.asks, c.asks, 'open');
    if (asks.length) m.asks = asks; else delete m.asks;
    // An answer given here clears waitingOn. The generic rule above keeps current's value when the other
    // side changed it too (or the base never had the ticket), which left the ticket "waiting on Tal" with
    // no open ask: the For you card came back as a bare waiting row. Resolving the last open ask ends the wait.
    const resolvedHere = (l.asks || []).some(la => la && la.state !== 'open'
      && [...(b?.asks || []), ...(c.asks || [])].some(o => o && o.n === la.n && o.state === 'open'));
    if (resolvedHere && !waitsOnTal(l) && waitsOnTal(m) && !asks.some(a => a.state === 'open')) delete m.waitingOn;
  }
  for (const k of ['resolvedAsks', 'decisions']) {
    if (!l[k] && !c[k]) continue;
    if (same(l[k], base[k])) continue; // local did not touch it: current's stands
    const rows = mergeHistory(l[k], c[k]);
    if (rows.length) m[k] = rows; else delete m[k];
  }
  if (base.stub === true) applyStubResult(m, base, l, c);
  return m;
}

/**
 * PRO168: an archive stub's `result` holds only `unverified`, so it never replaces the stored one: keep
 * current's and drop just the lines removed on the stub (a needs-tal tick). Without this current wins
 * whole (both sides differ) and the tick is lost.
 */
function applyStubResult(m, base, l, c) {
  if (c.result === undefined) { delete m.result; return; }
  m.result = clone(c.result);
  const gone = (base.result?.unverified || []).filter(x => !(l.result?.unverified || []).includes(x));
  if (!gone.length || !m.result?.unverified) return;
  const keep = m.result.unverified.filter(x => !gone.includes(x));
  if (keep.length) m.result.unverified = keep; else delete m.result.unverified;
}

/**
 * PRO121: both sides changed `meta`. Start from current, bring in each meta key only local changed,
 * and union `freeNotes` by n like review notes, so a free note added (or filed, dismissed) on one side
 * survives a write from the other.
 */
function mergeMeta(b, l, c) {
  const base = b || {};
  const loc = l || {};
  const m = clone(c) || {};
  for (const k of new Set([...Object.keys(loc), ...Object.keys(base)])) {
    if (k === 'freeNotes' || same(loc[k], base[k]) || !same(m[k], base[k])) continue;
    if (loc[k] === undefined) delete m[k]; else m[k] = clone(loc[k]);
  }
  if (loc.freeNotes || m.freeNotes || base.freeNotes) {
    const notes = mergeNotes(base.freeNotes, loc.freeNotes, m.freeNotes);
    if (notes.length) m.freeNotes = notes; else delete m.freeNotes;
  }
  return m;
}

/**
 * Top-level keys other than `sections` (meta, ticketTypes, version): local wins when only it changed a key,
 * `meta` changed on both sides merges key by key, anything else keeps current. Writes into `into` (a copy
 * of current) and returns it. Shared with the per-ticket save (PRO166, shared/tasks-ticket-save.js).
 */
export function mergeTopLevel(base, local, current, into) {
  for (const k of new Set([...Object.keys(local || {}), ...Object.keys(base || {})])) {
    if (k === 'sections') continue;
    if (same(local?.[k], base?.[k])) continue;
    if (!same(current?.[k], base?.[k])) {
      if (k === 'meta') into.meta = mergeMeta(base?.meta, local?.meta, current?.meta);
      continue;
    }
    if (local[k] === undefined) delete into[k]; else into[k] = clone(local[k]);
  }
  return into;
}

export function mergeTasksDocs(base, local, current) {
  const B = indexDoc(base); const L = indexDoc(local); const C = indexDoc(current);
  const merged = clone(current);

  mergeTopLevel(base, local, current, merged);
  // Sections only local has (a section added in the dashboard).
  for (const s of local?.sections || []) {
    if (!merged.sections.some(x => x.id === s.id) && !(base?.sections || []).some(x => x.id === s.id)) {
      merged.sections.push({ ...clone(s), tasks: [] });
    }
  }

  // Decide every ticket's final task and section.
  const final = new Map(); // id -> { task, section }
  for (const id of new Set([...B.keys(), ...L.keys(), ...C.keys()])) {
    const b = B.get(id); const l = L.get(id); const c = C.get(id);
    if (l && c) {
      const lChanged = !b || !same(l.task, b.task) || l.section !== b.section;
      const cChanged = !b || !same(c.task, b.task) || c.section !== b.section;
      let task; let section;
      if (!lChanged) { task = c.task; section = c.section; }
      else if (!cChanged) { task = l.task; section = l.section; }
      else {
        task = mergeTicket(b?.task, l.task, c.task);
        const lMoved = !b || l.section !== b.section;
        const cMoved = !b || c.section !== b.section;
        section = lMoved && !cMoved ? l.section : c.section;
      }
      final.set(id, { task: clone(task), section });
    } else if (l && !c) {
      // Removed remotely: stays removed unless we changed it.
      if (b && same(l.task, b.task) && l.section === b.section) continue;
      final.set(id, { task: clone(l.task), section: l.section });
    } else if (c && !l) {
      // Removed locally: stays removed unless the other side changed it.
      if (b && same(c.task, b.task) && c.section === b.section) continue;
      final.set(id, { task: clone(c.task), section: c.section });
    }
  }

  // Rebuild each section: local's order when the remote did not reorder it, else current's.
  for (const section of merged.sections) {
    const members = [...final.entries()].filter(([, v]) => v.section === section.id).map(([id]) => id);
    const memberSet = new Set(members);
    const remoteReordered = !same(sectionOrder(base, section.id).filter(id => C.has(id)), sectionOrder(current, section.id).filter(id => B.has(id)));
    const primary = remoteReordered ? sectionOrder(current, section.id) : sectionOrder(local, section.id);
    const secondary = remoteReordered ? sectionOrder(local, section.id) : sectionOrder(current, section.id);
    const ids = [];
    for (const id of [...primary, ...secondary, ...members]) {
      if (memberSet.has(id) && !ids.includes(id)) ids.push(id);
    }
    section.tasks = ids.map(id => final.get(id).task);
  }
  return merged;
}
