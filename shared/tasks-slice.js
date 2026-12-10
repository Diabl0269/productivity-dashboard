/**
 * shared/tasks-slice.js (PRO168): the "live slice" of the tracker. Every ticket outside the archive in
 * full; each archive ticket as a one-line stub, loaded in full on demand (GET /api/tickets). Pure: no fs,
 * no DOM, no clock (the caller passes `now`). Archive tickets closed within `keepDays` stay full.
 */
// Kept here (not imported from home-overview.js) so shared/tasks-files.js, which every `ch` command loads,
// stays free of the Home modules; home-overview.js re-exports it.
const SHIP_MOVES = new Set(['review', 'done']);
const ms = v => { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : null; };

/** When a closed ticket last shipped or closed (ms): its last move into review or done, else its result's time; null when unknown. */
export function closedAtMs(task) {
  const h = Array.isArray(task?.history) ? task.history : [];
  for (let i = h.length - 1; i >= 0; i--) if (h[i] && SHIP_MOVES.has(h[i].to) && ms(h[i].at) !== null) return ms(h[i].at);
  return ms(task?.result?.at);
}

const DAY = 86400000;
// Copied onto a stub only when the ticket has them; `id`, `title` and `stub: true` always.
const STUB_KEYS = ['type', 'project', 'parentId', 'labels', 'updated', 'created', 'priority', 'checked', 'lane', 'model', 'reviewOf'];

export function isStub(t) { return !!t && t.stub === true; }

export function stubOf(t) {
  const out = { id: t.id, title: t.title, stub: true };
  for (const k of STUB_KEYS) if (t[k] !== undefined && t[k] !== null) out[k] = t[k];
  if (Array.isArray(t.result?.unverified) && t.result.unverified.length) out.result = { unverified: t.result.unverified };
  return out;
}

/** A new document: `doc` is not modified (the store's read cache hands out shared objects). */
// 7 = home-overview.js FINISHED_DAYS: Home's "Finished lately" reads history/result of archive tickets closed
// that recently, so those stay full. (Measured 2026-12-10 on the real tracker: 7 days keeps 16 full, 1.09 MB
// gzipped; 14 days kept 384, 1.57 MB.)
export function liveSlice(doc, { now = Date.now(), keepDays = 7 } = {}) {
  const from = now - keepDays * DAY;
  return {
    ...doc,
    sections: (doc.sections || []).map((s) => {
      if (s.id !== 'archive') return s;
      return {
        ...s,
        tasks: (s.tasks || []).map((t) => {
          const at = closedAtMs(t);
          return at !== null && at >= from ? t : stubOf(t);
        }),
      };
    }),
  };
}
