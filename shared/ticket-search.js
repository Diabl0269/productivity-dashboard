/**
 * shared/ticket-search.js (PRO201): the one ticket matcher. Pure: no fs, no DOM.
 *
 * Home > Tickets (shared/home-ticket-rows.js) and GET /api/tickets/search (server/tickets-search-route.js) match
 * free text and query words (shared/home-ticket-query.js) against the same field list, `haystackText`. The server
 * also reads a ticket's notes and result lines (`row.searchExtra`), which Home rows do not carry.
 *
 *   haystackText(row)                      -> lowercase text of the fields a search reads
 *   labelsOf(t) / modelOf(t)               -> labels (trimmed) / the model a ticket names
 *   searchRowOf(t, section, byId)          -> a row shaped like a Home row, built from a stored ticket
 *   searchTickets(doc, opts)               -> { results, total, offset, limit, nextOffset }
 */

import { parseQuery, queryMatches } from './home-ticket-query.js';

export const labelsOf = t => (Array.isArray(t.labels) ? t.labels : []).map(l => String(l).trim()).filter(Boolean);

export function modelOf(t) {
  const label = labelsOf(t).find(l => /^model:\s*\S/i.test(l));
  if (label) return label.replace(/^model:\s*/i, '').toLowerCase();
  return typeof t.model === 'string' ? t.model.trim() : '';
}

/** The fields free text is found in: id, title, description, epic, place, lane, project, assignee, model, state, labels (+ notes and results on the server). */
export function haystackText(r) {
  const parts = [r.id, r.title, r.description, r.epicId, r.epicTitle, r.placeName, r.lane, r.project, r.assignee, r.model, r.state, ...r.labels];
  if (r.searchExtra) parts.push(r.searchExtra);
  return parts.join(' ').toLowerCase();
}

const MAX_EXTRA = 20000;

/** Every string inside a value (notes, result lines, review notes), joined; capped. */
function flatText(v, out = [], budget = { n: MAX_EXTRA }) {
  if (budget.n <= 0 || v == null) return out;
  if (typeof v === 'string') { out.push(v); budget.n -= v.length; } else if (Array.isArray(v)) { for (const x of v) flatText(x, out, budget); } else if (typeof v === 'object') { for (const k of ['text', 'body', 'note', 'line', 'title']) if (typeof v[k] === 'string') flatText(v[k], out, budget); }
  return out;
}

const CLOSED = new Set(['done', 'archive']);
const LATER = new Set(['inbox', 'backlog']);

/** A row for the matcher from a stored ticket. `state` is by column (the server has no run data); archive and done are 'done'. */
export function searchRowOf(t, section, byId) {
  let epic = null;
  const seen = new Set();
  for (let cur = t; cur && !seen.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId)?.t : null) {
    if (cur.type === 'epic') { epic = cur; break; }
    seen.add(cur.id);
  }
  const state = CLOSED.has(section) ? 'done' : section === 'review' ? 'in review' : LATER.has(section) ? 'later' : 'waiting';
  const notes = [...flatText(t.notes), ...flatText(t.result), ...flatText(t.reviewNotes)].join(' ');
  return {
    id: t.id, title: t.title || '', type: t.type || 'task', section, parentId: t.parentId || null,
    epicId: epic ? epic.id : null, epicTitle: epic ? (epic.title || '') : '', placeName: '',
    lane: t.lane || epic?.lane || '', project: t.project || '', state, model: modelOf(t),
    labels: labelsOf(t).filter(l => !/^model:/i.test(l)),
    updated: t.updated || t.created || '', created: t.created || '',
    description: t.description || '', assignee: t.assignee || '', priority: t.priority || '', energy: t.energy || '',
    dueDate: t.dueDate || '', snoozeUntil: t.snoozeUntil || '', custom: t.custom || null, blocked: !!t.blocked,
    checksOpen: (t.checks || []).filter(c => c && !c.checked && !c.handedTo).length,
    notes: (t.reviewNotes || []).length, searchExtra: notes,
  };
}

/** A short piece of the text around the first query word found in a field the title does not show. */
export function snippetOf(row, parsed, width = 120) {
  const words = [...parsed.words, ...parsed.terms.filter(t => !/^(id|key|label|project|type|status|section|model|assignee|priority|energy|epic|due|is|has)$/.test(t.key)).map(t => t.raw)];
  if (!words.length) return '';
  for (const field of [row.title, row.description, row.searchExtra]) {
    const low = String(field || '').toLowerCase();
    for (const w of words) {
      const at = low.indexOf(w);
      if (at < 0) continue;
      const from = Math.max(0, at - Math.floor((width - w.length) / 2));
      const piece = String(field).slice(from, from + width).replace(/\s+/g, ' ').trim();
      return `${from > 0 ? '…' : ''}${piece}${from + width < String(field).length ? '…' : ''}`;
    }
  }
  return '';
}

export const SEARCH_DEFAULT_LIMIT = 50;
export const SEARCH_MAX_LIMIT = 500;

/**
 * Search a tasks document. opts: { q, section, project, limit, offset, now }. Newest first (updated, then id).
 * An empty query matches every ticket of the section/project.
 */
export function searchTickets(doc, { q = '', section = '', project = '', limit = SEARCH_DEFAULT_LIMIT, offset = 0, now = Date.now() } = {}) {
  const parsed = parseQuery(q);
  const all = [];
  const byId = new Map();
  for (const s of doc?.sections || []) for (const t of s.tasks || []) if (t && t.id && !byId.has(t.id)) byId.set(t.id, { t, section: s.id });
  for (const { t, section: sec } of byId.values()) {
    if (section && sec !== section) continue;
    if (project && (t.project || '') !== project) continue;
    all.push(searchRowOf(t, sec, byId));
  }
  const hits = all.filter(r => queryMatches(r, parsed, haystackText, now));
  hits.sort((a, b) => (a.updated === b.updated ? (a.id < b.id ? -1 : 1) : a.updated < b.updated ? 1 : -1));
  const lim = Math.min(Math.max(1, Math.floor(Number(limit)) || SEARCH_DEFAULT_LIMIT), SEARCH_MAX_LIMIT);
  const off = Math.max(0, Math.floor(Number(offset)) || 0);
  const page = hits.slice(off, off + lim);
  return {
    results: page.map(r => ({ id: r.id, title: r.title, type: r.type, section: r.section, project: r.project, updated: r.updated, snippet: snippetOf(r, parsed) })),
    total: hits.length, offset: off, limit: lim, nextOffset: off + lim < hits.length ? off + lim : null,
  };
}
