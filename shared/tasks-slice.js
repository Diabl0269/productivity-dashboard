/**
 * shared/tasks-slice.js (PRO168, PRO200): the "live slice" of the tracker. Every ticket arrives as a summary
 * (shared/ticket-summary.js: `stub: true`, its short fields and a computed `summary`) except the hot ones
 * (`holdsFull`: in review or in progress, under a review ticket, an open ask, check, note or held PR, an open pick;
 * a ticket closed within 7 days is a summary that carries what Finished lately and the Checks page read). The page loads a summary in full on demand (GET /api/tickets). Pure: no fs, no DOM,
 * no clock (the caller passes `now`).
 */
import { closedAtMs, isStub, summaryOf, holdsFull, underReviewIds, underOpenEpicIds, KEEP_CLOSED_DAYS } from './ticket-summary.js';

export { closedAtMs, isStub };

/** A ticket as a summary (PRO200: the old one-line stub plus the summary fields). */
export const stubOf = summaryOf;

/** The ids of tickets in `doc` that must stay full (holdsFull over the whole document). */
export function fullIdsOf(doc, { now = Date.now(), keepDays = KEEP_CLOSED_DAYS } = {}) {
  const sectionOf = new Map();
  const byId = new Map();
  for (const s of doc.sections || []) for (const t of s.tasks || []) {
    if (t && t.id && !byId.has(t.id)) { byId.set(t.id, t); sectionOf.set(t.id, s.id); }
  }
  const under = underReviewIds(byId.keys(), { sectionOf: id => sectionOf.get(id), parentOf: id => byId.get(id)?.parentId || null });
  const epicOpen = underOpenEpicIds(byId.keys(), { sectionOf: id => sectionOf.get(id), parentOf: id => byId.get(id)?.parentId || null, typeOf: id => byId.get(id)?.type });
  const out = new Set();
  for (const [id, t] of byId) if (holdsFull(t, sectionOf.get(id), { now, keepDays, underReview: under.has(id), epicOpen: epicOpen.has(id) })) out.add(id);
  return out;
}

/** A new document: `doc` is not modified (the store's read cache hands out shared objects). */
export function liveSlice(doc, { now = Date.now(), keepDays = KEEP_CLOSED_DAYS } = {}) {
  const full = fullIdsOf(doc, { now, keepDays });
  return {
    ...doc,
    sections: (doc.sections || []).map(s => ({
      ...s,
      tasks: (s.tasks || []).map(t => (t && full.has(t.id) ? t : summaryOf(t, s.id, { now, keepDays }))),
    })),
  };
}
