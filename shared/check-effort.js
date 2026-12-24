/**
 * shared/check-effort.js — AGE472: what kind of check a ticket's checks are (Look, Listen, Try in app, In person,
 * Waiting) and roughly how long they take, worked out from what each check carries. Also the sort, group and
 * type-filter helpers of the Checks page. Pure (no fs, no DOM).
 */

export const CHECK_KINDS = [
  { slug: 'look', label: 'Look', group: 'Quick look', minutes: 1 },
  { slug: 'listen', label: 'Listen', group: 'Listen', minutes: 3 },
  { slug: 'try', label: 'Try in app', group: 'Try in the app', minutes: 5 },
  // PRO236: set from the ticket (a marketing short), never from what a check carries; minutes stay the checks' own.
  { slug: 'short', label: 'Short', group: 'Shorts: sound and video', minutes: 0 },
  { slug: 'person', label: 'In person', group: 'In person: hardware, sign-in, a pick', minutes: 10 },
  { slug: 'waiting', label: 'Waiting', group: 'Waiting on a merge', minutes: 0 },
];
/** AGE489: things on the Checks page that are answered in place, not ticked (questions, merges, readings, picks). */
export const DECISIONS_GROUP = 'Decisions: answer in place';
export const DECISION_KINDS = [
  { slug: 'question', label: 'Question', group: 'Questions', minutes: 1 },
  { slug: 'merge', label: 'Merge', group: 'Merges', minutes: 2 },
  { slug: 'reading', label: 'Reading', group: 'Readings to confirm', minutes: 1 },
  { slug: 'pick', label: 'Pick', group: 'Picks', minutes: 3 },
];
const ORDER = CHECK_KINDS.map(k => k.slug);
const MINUTES = Object.fromEntries(CHECK_KINDS.map(k => [k.slug, k.minutes]));
const PERSON_RE = /\b(hardware|physical|controller|sign[- ]?in|log[- ]?in|console|consent|password|2fa)\b/i;

const SHORT_TITLE_RE = /^\s*short(\s+\d+\b|\s*:)/i;
/** PRO236: is this ticket a marketing short ("Short: ...", "Short 19: ...")? "Review: ..." and "Co-task: ..." are not. */
export const isShortTicket = t => !!t && t.type !== 'epic' && t.project === 'marketing' && SHORT_TITLE_RE.test(t.title ?? '');
/** PRO236: a short's sound approval question ("Marketing: sound for <title>: approve?"), whatever ticket holds it. */
export const isShortSoundAsk = text => /^\s*Marketing:(?=.*\bsound\b)(?=.*\bapprove\b)/i.test(String(text ?? ''));

/** The kind slug of one unticked check. */
export function kindOfCheck(check) {
  const c = check || {};
  if (c.heldPr) return 'waiting'; // an unmerged change
  if (PERSON_RE.test(`${c.text ?? ''} ${c.noVideo ?? ''} ${c.noProject ?? ''}`)) return 'person';
  if (c.audio || c.clips?.length) return 'listen';
  if (c.video || c.image) return 'look';
  return 'try'; // a project, or nothing attached: done by hand in the app
}

/** The kind slug of a needs-tal line ({ text, media? }; the text starts with its tag: taste / hardware / outside / consent). */
export function kindOfLine(line) {
  const tag = /^\s*(taste|hardware|outside|consent)\b/i.exec(String(line?.text ?? ''))?.[1]?.toLowerCase();
  return tag === 'hardware' || tag === 'outside' || tag === 'consent' ? 'person' : 'look';
}

/**
 * { kind, minutes, short? } of a ticket: `checks` are its UNTICKED checks, `lines` its needs-tal lines. `short`
 * (something open here is about a marketing short) wins over Look, Listen and Try; an In person row keeps its kind
 * and only carries the flag, which the Short filter also matches. A waiting row gets neither.
 */
export function ticketEffort({ checks = [], lines = [], finished = false, short = false } = {}) {
  if (finished) return { kind: 'waiting', minutes: 0 };
  const kinds = [...checks.map(kindOfCheck), ...lines.map(kindOfLine)].filter(k => k !== 'waiting');
  if (!kinds.length) return { kind: 'waiting', minutes: 0 };
  const kind = kinds.reduce((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a));
  const minutes = kinds.reduce((n, k) => n + MINUTES[k], 0);
  if (!short) return { kind, minutes };
  return { kind: kind === 'person' ? kind : 'short', minutes, short: true };
}

/** "~5 min", or an en dash for no estimate. */
export const effortText = minutes => (minutes > 0 ? `~${minutes} min` : '–');

const byEntered = (a, b) => (a.enteredAt < b.enteredAt ? -1 : a.enteredAt > b.enteredAt ? 1 : 0);
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const SORTS = {
  shortest: (a, b) => ((a.minutes || Infinity) - (b.minutes || Infinity) || 0) || byEntered(a, b) || byId(a, b),
  oldest: (a, b) => byEntered(a, b) || byId(a, b),
  newest: (a, b) => byEntered(b, a) || byId(a, b),
};

/** A new array of `rows` in the chosen order (an unknown sort is Shortest first). */
export function sortRows(rows, sort) {
  return [...rows].sort(SORTS[sort] || SORTS.shortest);
}

/** [{ kind, label (the group heading text), rows }] in kind order (decision kinds first), empty groups dropped. */
export function groupByKind(rows) {
  return [...DECISION_KINDS, ...CHECK_KINDS].map(k => ({ kind: k.slug, label: k.group, rows: rows.filter(r => r.kind === k.slug) })).filter(g => g.rows.length);
}

/**
 * AGE584: Group by Effort goes by the row's own minutes (a sum over its checks), so a heading never promises less than
 * its rows take. `max` is the most minutes a row of that group takes; no estimate comes last.
 */
export const EFFORT_GROUPS = [
  { slug: 'quick', label: 'Up to 2 min', max: 2 },
  { slug: 'short', label: '3 to 5 min', max: 5 },
  { slug: 'medium', label: '6 to 15 min', max: 15 },
  { slug: 'long', label: 'Over 15 min', max: Infinity },
];
export const NO_ESTIMATE_GROUP = 'Waiting, nothing to do yet';

/** [{ kind (the group's slug), label, rows }] by minutes, shortest group first, empty groups dropped. */
export function groupByEffort(rows) {
  const of = r => (r.minutes > 0 ? EFFORT_GROUPS.find(g => r.minutes <= g.max).slug : 'none');
  return [...EFFORT_GROUPS, { slug: 'none', label: NO_ESTIMATE_GROUP }].map(g => ({ kind: g.slug, label: g.label, rows: rows.filter(r => of(r) === g.slug) })).filter(g => g.rows.length);
}

/** AGE584: the Effort filter. A row with no estimate (waiting on a merge, or finished) is in none of them. */
export const EFFORT_FILTERS = [
  { slug: 'max2', label: '2 min or less', has: r => r.minutes > 0 && r.minutes <= 2 },
  { slug: 'max5', label: '5 min or less', has: r => r.minutes > 0 && r.minutes <= 5 },
  { slug: 'over5', label: 'Over 5 min', has: r => r.minutes > 5 },
];

/** Whole days since a row started waiting for its answer or tick; null when it carries no date. */
export function daysWaited(row, now = Date.now()) {
  const at = Date.parse(row.enteredAt || '');
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / 86400000)) : null;
}

/** AGE584: the Waited filter: rows that have waited at least that long. A row with no date is in none of them. */
export const WAITED_FILTERS = [[1, 'A day or more'], [3, '3 days or more'], [7, 'A week or more']]
  .map(([days, label]) => ({ slug: `d${days}`, label, has: (r, now) => (daysWaited(r, now) ?? -1) >= days }));

const isOfKind = (row, slug) => row.kind === slug || (slug === 'short' && !!row.short);

/** [{ slug, label, count }] for the kinds present, in kind order (decision kinds first). */
export function kindCounts(rows) {
  return [...DECISION_KINDS, ...CHECK_KINDS].map(k => ({ slug: k.slug, label: k.label, count: rows.filter(r => isOfKind(r, k.slug)).length })).filter(c => c.count > 0);
}

/** Rows of one kind ('' or 'all' keeps all); Short also keeps the decisions and In person rows about a short. */
export function filterByKind(rows, slug) {
  return !slug || slug === 'all' ? rows : rows.filter(r => isOfKind(r, slug));
}
