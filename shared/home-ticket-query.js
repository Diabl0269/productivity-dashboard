/**
 * shared/home-ticket-query.js (PRO148): the query words of the Home Tickets filter box, the ones the old Search tab
 * had (id:, key:, label:, project:, type:, status:, model:) plus a few more. Pure: no DOM.
 *
 *   parseQuery(text)                 -> { terms: [{ key, value }], words: [string] }  (space-separated, all ANDed)
 *   queryMatches(row, parsed, now)   -> boolean
 *   queryShowsDone(text)              -> boolean   the words name finished tickets (id:X, status:done, is:done), so they show without "show done"
 *   inRange(date, range, now)        -> boolean   range: '' (any) | '7' | '30' | 'older' (days)
 *   RANGES                           -> [['', 'Any time'], ['7', 'Last 7 days'], ...]
 *
 * Words: `key:value` with a known key is a term; anything else (also an unknown `foo:bar`) is free text and must be
 * found in the row's id, title, description, labels, project, assignee, model, epic, place, lane or state.
 *   id:T42 key:T42     exact id               label:auth     a label contains it       project:app   exact project
 *   type:bug           exact type             status:todo    exact column (also section:)  model:opus   model contains it
 *   assignee:x  priority:high  energy:low     epic:ID        under that epic (or it is the epic)
 *   due:overdue|today|soon|has|YYYY-MM-DD     is:blocked|stale|snoozed|done     has:check|note|parent|due
 *   <field>:value                             a custom field (its id) contains the value
 */

export const RANGES = [['', 'Any time'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['older', 'Older than 30 days']];
const KNOWN = new Set(['id', 'key', 'label', 'project', 'type', 'status', 'section', 'model', 'assignee', 'priority', 'energy',
  'epic', 'due', 'is', 'has']);
const DAY = 86400000;

export function parseQuery(text) {
  const terms = [];
  const words = [];
  for (const raw of String(text || '').trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z][a-z0-9-]*):(.+)$/i.exec(raw);
    if (m) {
      terms.push({ key: m[1].toLowerCase(), value: m[2].trim().toLowerCase(), raw: raw.toLowerCase() });
    } else words.push(raw.toLowerCase());
  }
  return { terms, words };
}

const ymd = d => new Date(d).toISOString().slice(0, 10);

/** Whole days between a date (YYYY-MM-DD or ISO) and now; null when it has none. */
function daysAgo(date, now) {
  const t = Date.parse(date);
  if (!date || Number.isNaN(t)) return null;
  const startOfToday = Date.parse(ymd(now));
  return Math.floor((startOfToday - Date.parse(ymd(t))) / DAY);
}

export function inRange(date, range, now = Date.now()) {
  if (!range) return true;
  const d = daysAgo(date, now);
  if (d === null) return false;
  if (range === 'older') return d > 30;
  const n = Number(range);
  return Number.isFinite(n) && d <= n;
}

function dueDays(row, now) {
  const d = daysAgo(row.dueDate, now);
  return d === null ? null : -d;
}

function isStale(row, now) {
  if (row.section !== 'todo' && row.section !== 'in-progress') return false;
  const d = daysAgo(row.updated || row.created, now);
  return d !== null && d >= 14;
}

const lc = v => String(v || '').toLowerCase();

function termMatches(row, { key, value }, now) {
  switch (key) {
    case 'id': case 'key': return lc(row.id) === value;
    case 'label': return row.labels.some(l => lc(l).includes(value));
    case 'project': return lc(row.project) === value;
    case 'type': return lc(row.type) === value;
    case 'status': case 'section': return lc(row.section) === value;
    case 'model': return lc(row.model).includes(value);
    case 'assignee': return lc(row.assignee).includes(value);
    case 'priority': return lc(row.priority || 'medium') === value;
    case 'energy': return lc(row.energy) === value;
    case 'epic': return lc(row.epicId) === value || lc(row.id) === value || lc(row.parentId) === value;
    case 'due': {
      const d = dueDays(row, now);
      if (value === 'has') return d !== null;
      if (value === 'overdue') return d !== null && d < 0;
      if (value === 'today') return d === 0;
      if (value === 'soon') return d !== null && d >= 0 && d <= 3;
      return lc(row.dueDate) === value;
    }
    case 'is':
      if (value === 'blocked') return !!row.blocked;
      if (value === 'stale') return isStale(row, now);
      if (value === 'snoozed') return !!row.snoozeUntil && (daysAgo(row.snoozeUntil, now) ?? 1) <= 0;
      if (value === 'done') return row.state === 'done';
      return false;
    case 'has':
      if (value === 'check') return row.checksOpen > 0;
      if (value === 'note') return row.notes > 0;
      if (value === 'parent') return !!row.parentId;
      if (value === 'due') return !!row.dueDate;
      return false;
    default: return false;
  }
}

/** True when the text asks for finished tickets by name: id:X, status:done / archive, is:done (so "show done" need not be on). */
export function queryShowsDone(text) {
  return parseQuery(text).terms.some(t => t.key === 'id' || t.key === 'key' || (t.key === 'is' && t.value === 'done')
    || ((t.key === 'status' || t.key === 'section') && (t.value === 'done' || t.value === 'archive')));
}

/** True when the row passes every term and word of a parsed query. */
export function queryMatches(row, parsed, haystackOf, now = Date.now()) {
  for (const t of parsed.terms) {
    if (KNOWN.has(t.key)) { if (!termMatches(row, t, now)) return false; continue; }
    const custom = row.custom && row.custom[t.key];
    if (custom !== undefined) { if (!lc(custom).includes(t.value)) return false; continue; }
    if (!haystackOf(row).includes(t.raw)) return false; // an unknown `foo:bar` is plain text, as the old Search did
  }
  if (parsed.words.length) {
    const h = haystackOf(row);
    if (!parsed.words.every(w => h.includes(w))) return false;
  }
  return true;
}
