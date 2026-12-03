/**
 * shared/home-note-sources.js — where an open note came from, for the Notes tab's filter chips (PRO145).
 *
 * Only what the stored data tells apart: a free note (the N box, no ticket), a review note written
 * against a check, and any other note on a ticket. A note written in the Lanes view is stored exactly
 * like one written on the Plan page or in a ticket (`area` is where it files, not where it was typed),
 * so there is no "from lanes" source.
 *
 * Pure (no DOM).
 */

export const NOTE_SOURCES = Object.freeze([
  { id: 'all', label: 'All', empty: 'No open notes here. Press N to write one.' },
  { id: 'mine', label: 'Written by me', empty: 'No open notes written by me here. Press N to write one.' },
  { id: 'checks', label: 'From checks', empty: 'No open notes from checks here.' },
  { id: 'tickets', label: 'On tickets', empty: 'No open notes on tickets (outside checks) here.' },
]);

/** The source of one Notes tab item ({ note, ticketId? }). */
export function noteSource(item) {
  if (!item.ticketId) return 'mine';
  return item.note?.check ? 'checks' : 'tickets';
}

/** A stored or asked source id, or 'all' when it is none of ours. */
export const sourceId = (id) => (NOTE_SOURCES.some(s => s.id === id) ? id : 'all');

export function countSources(items) {
  const counts = Object.fromEntries(NOTE_SOURCES.map(s => [s.id, 0]));
  for (const item of items) { counts.all += 1; counts[noteSource(item)] += 1; }
  return counts;
}

export function filterBySource(items, id) {
  const want = sourceId(id);
  return want === 'all' ? items : items.filter(item => noteSource(item) === want);
}
