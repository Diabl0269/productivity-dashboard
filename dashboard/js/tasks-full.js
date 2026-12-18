// tasks-full.js - PRO168, PRO200: tickets arrive as summaries (stubs: the live slice) unless hot; this loads them in
// full on demand.
//
// ensureFull(ids): the given stubs (task detail, writers; ticket-store.js ensureAllFull() asks for every one). A full ticket replaces an unedited stub row in place (same
// object, so open views keep it; loadTicketRow sets stub: false); an edited stub is left alone, the server save merges it with the stored
// ticket (PRO166). Every fetch failure (an older server has no GET /api/tickets) is a quiet no-op.

import { loadTicketRow, serializeTicketRow } from './tasks-json.js';
import { baseCanonOf, fillBase, isBaseBuilt } from './tasks-ticket-io.js';

const CHUNK = 200;

let getState = null;
let onFilled = null;

/** Late-bound like the other modules (tasks-main.js wires it) so this file never imports the view code. */
export function setFullCallbacks({ stateFn, filledFn }) {
  getState = stateFn;
  onFilled = filledFn || null; // after single tickets: nothing on screen changed, only caches are old
}

export function isStub(task) { return !!task && task.stub === true; }

/**
 * Put a freshly loaded row's fields into an existing row, keeping the row object and its internal id.
 * PRO177: the open panel keeps nodes it already drew, so a list they hold stays the same array.
 */
export function assignRowInPlace(row, loaded) {
  const next = { ...loaded, id: row.id };
  for (const [key, value] of Object.entries(next)) {
    const current = row[key];
    if (Array.isArray(current) && Array.isArray(value) && current !== value) {
      current.splice(0, current.length, ...value);
      next[key] = current;
    }
  }
  Object.assign(row, next);
  return row;
}

/** Put fetched full tickets into the state rows and the save base. Returns true when a row changed. */
function applyTickets(state, tickets) {
  const rows = new Map();
  for (const s of state.sections) for (const t of state.tasks[s.id] || []) if (t.taskId) rows.set(t.taskId, { row: t, section: s.id });
  // PRO200: with no edit since the load and no base yet, every row is still the stub as loaded, so it is unedited
  // by definition; asking baseCanonOf would build the whole save base just to open one ticket.
  const untouched = !state.hasChanges && !isBaseBuilt();
  const filled = [];
  let changed = false;
  for (const full of tickets) {
    const hit = rows.get(full.id);
    if (!hit) { filled.push(full); continue; }
    if (!isStub(hit.row)) { filled.push(full); continue; }
    if (!untouched) {
      const canon = baseCanonOf(full.id);
      // Unedited: its serialised form is still what the base holds for the stub.
      if (canon === null || JSON.stringify(serializeTicketRow(hit.row)) !== canon) continue;
    }
    assignRowInPlace(hit.row, loadTicketRow(full, hit.section));
    filled.push(full);
    changed = true;
  }
  fillBase(filled);
  return changed;
}

async function fetchTickets(query) {
  try {
    const res = await fetch(`/api/tickets?${query}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data.tickets) ? data.tickets : null;
  } catch { return null; }
}

function finish(state, tickets) {
  if (!applyTickets(state, tickets)) return;
  onFilled?.();
}

const inflight = new Map(); // ticket id -> promise of its chunk

/** Load these tickets in full when the state holds them as stubs. Resolves false when it could not. */
export async function ensureFull(ids) {
  const state = getState?.();
  if (!state) return false;
  const stubIds = [...new Set(ids)].filter((id) => {
    for (const s of state.sections) { const t = (state.tasks[s.id] || []).find((x) => x.taskId === id); if (t) return isStub(t); }
    return false;
  });
  if (!stubIds.length) return true;
  const waits = [];
  const fresh = [];
  for (const id of stubIds) (inflight.has(id) ? waits.push(inflight.get(id)) : fresh.push(id));
  for (let i = 0; i < fresh.length; i += CHUNK) {
    const chunk = fresh.slice(i, i + CHUNK);
    const p = (async () => {
      const tickets = await fetchTickets(`ids=${chunk.map(encodeURIComponent).join(',')}`);
      if (!tickets) return false;
      finish(state, tickets);
      return true;
    })();
    for (const id of chunk) inflight.set(id, p);
    p.finally(() => { for (const id of chunk) if (inflight.get(id) === p) inflight.delete(id); });
    waits.push(p);
  }
  return (await Promise.all(waits)).every(Boolean);
}

/** Tests: forget in-flight requests. */
export function resetFull() { inflight.clear(); }
