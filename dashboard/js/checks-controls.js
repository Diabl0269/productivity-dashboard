// checks-controls.js — AGE472: the Checks page's own controls (Group, Sort, Effort, Waited, Tag, epic-progress and type chips) and the chips each row
// carries (kind, effort, epic still open). AGE489: rows are page items (checks, questions, merges, readings, picks). One setting per browser each (localStorage `checks.*`).
// Rules: shared/check-effort.js.

import { kindCounts, filterByKind, sortRows, groupByKind, groupByEffort, effortText, daysWaited, CHECK_KINDS, DECISION_KINDS, DECISIONS_GROUP, EFFORT_FILTERS, WAITED_FILTERS } from '../../shared/check-effort.js';
import { tagCounts, filterByTag } from '../../shared/ask-tags.js';
import { tagChip } from './ask-tag-ui.js';

const KEYS = { group: 'checks.group', sort: 'checks.sort', kind: 'checks.kind', tag: 'checks.tag', area: 'checks.area', effort: 'checks.effort', waited: 'checks.waited' };
// PRO227: the two outer areas under Decisions. `has` picks a check row's area; decisions belong to neither.
const AREAS = [
  { slug: 'done', label: 'Fully done', has: r => r.type === 'check' && r.fullyDone },
  { slug: 'partial', label: 'In progress', has: r => r.type === 'check' && !r.fullyDone },
];
const GROUPS = [['effort', 'Effort'], ['type', 'Type'], ['none', 'None']];
const GROUP_FN = { effort: groupByEffort, type: groupByKind };
const SORT_OPTIONS = [['shortest', 'Shortest first'], ['oldest', 'Oldest first'], ['newest', 'Newest first']];

function get(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
function set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage off: the choice lasts for this visit */ } }

const node = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
};

const groupSetting = () => (GROUPS.some(([v]) => v === get(KEYS.group)) ? get(KEYS.group) : 'effort');
const sortSetting = () => (SORT_OPTIONS.some(([v]) => v === get(KEYS.sort)) ? get(KEYS.sort) : 'shortest');
/** The saved type, or '' when no row carries it any more (a stale choice must not hide everything). */
const kindSetting = rows => (filterByKind(rows, get(KEYS.kind)).length ? get(KEYS.kind) : '');
const tagSetting = tags => (tags.some(t => t?.area && t.area === get(KEYS.tag)) ? get(KEYS.tag) : '');

/** The saved area, or '' when no row is in it any more. */
const areaSetting = rows => AREAS.find(a => a.slug === get(KEYS.area) && rows.some(a.has)) || null;

/** AGE584: the saved Effort or Waited filter ({ slug, label, has }), or null when it matches no row any more. */
const pickFilter = (filters, key, rows) => filters.find(f => f.slug === get(key) && rows.some(r => f.has(r))) || null;

/** Forget every filter ("Show all" after they left nothing); Group and Sort stay. */
export function resetFilters() { for (const k of ['area', 'kind', 'tag', 'effort', 'waited']) set(KEYS[k], ''); }

function selectField(label, name, options, current, onChange) {
  const wrap = node('label', 'ck-field');
  wrap.append(node('span', 'ck-field-label', label));
  const sel = node('select', 'ck-select');
  sel.dataset.ckControl = name;
  for (const [value, text] of options) {
    const o = node('option', null, text);
    o.value = value;
    sel.appendChild(o);
  }
  sel.value = current;
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.appendChild(sel);
  return wrap;
}

/** The control bar. `rows` are all rows before filtering, `tags` their tags (same order). */
export function renderControls(rows, tags, redraw) {
  const bar = node('div', 'ck-controls');
  const save = (key, name) => value => { set(key, value); redraw?.({ focusControl: name }); };
  bar.appendChild(selectField('Group', 'group', GROUPS, groupSetting(), save(KEYS.group, 'group')));
  bar.appendChild(selectField('Sort', 'sort', SORT_OPTIONS, sortSetting(), save(KEYS.sort, 'sort')));
  // AGE584: how long an item takes, and how long it has waited.
  for (const [label, name, any, filters] of [['Effort', 'effort', 'Any', EFFORT_FILTERS], ['Waited', 'waited', 'Any time', WAITED_FILTERS]]) {
    const options = filters.map(f => [f.slug, f.label, rows.filter(r => f.has(r)).length]).filter(([, , n]) => n > 0);
    if (!options.length) continue;
    bar.appendChild(selectField(label, name, [['', any], ...options.map(([v, text, n]) => [v, `${text} (${n})`])], pickFilter(filters, KEYS[name], rows)?.slug || '', save(KEYS[name], name)));
  }
  const areas = tagCounts(tags);
  if (areas.length) {
    const options = [['', 'All'], ...areas.map(a => [a.slug, `${a.label} (${a.count})`])];
    bar.appendChild(selectField('Tag', 'tag', options, tagSetting(tags), save(KEYS.tag, 'tag')));
  }
  // PRO235: the two chip groups share a line with a divider between them; the clip hides it when they wrap.
  const chipLine = node('div', 'ck-chip-line');
  const chipGroups = node('div', 'ck-chip-groups');
  chipLine.appendChild(chipGroups);
  bar.appendChild(chipLine);
  const press = b => { for (const c of b.parentElement.children) c.setAttribute('aria-pressed', c === b ? 'true' : 'false'); };
  if (rows.some(r => r.type === 'check')) {
    const current = areaSetting(rows)?.slug || '';
    const areaBar = node('div', 'ck-types');
    areaBar.setAttribute('role', 'group');
    areaBar.setAttribute('aria-label', 'Filter by epic progress');
    const chips = AREAS.map(a => [a.slug, a.label, rows.filter(a.has).length]).filter(([, , n]) => n > 0);
    for (const [slug, label, count] of [['', 'All epics', rows.length], ...chips]) {
      const b = node('button', 'ck-type', `${label} ${count}`);
      b.type = 'button';
      b.dataset.ckArea = slug || 'all';
      b.setAttribute('aria-pressed', current === slug ? 'true' : 'false');
      b.addEventListener('click', () => { press(b); set(KEYS.area, slug); redraw?.({ focusArea: slug || 'all' }); });
      areaBar.appendChild(b);
    }
    chipGroups.appendChild(areaBar);
  }
  const types = node('div', 'ck-types');
  types.setAttribute('role', 'group');
  types.setAttribute('aria-label', 'Filter by type');
  const kind = kindSetting(rows);
  const add = (slug, label, count) => {
    const b = node('button', 'ck-type', `${label} ${count}`);
    b.type = 'button';
    b.dataset.ckKind = slug || 'all';
    b.setAttribute('aria-pressed', kind === slug ? 'true' : 'false');
    b.addEventListener('click', () => { press(b); set(KEYS.kind, slug); redraw?.({ focusKind: slug || 'all' }); });
    types.appendChild(b);
  };
  add('', 'All', rows.length);
  kindCounts(rows).forEach(c => add(c.slug, c.label, c.count));
  chipGroups.appendChild(types);
  return bar;
}

/**
 * { rows (filtered, in drawn order), sections }. Sections are drawn top to bottom: Decisions, then Fully done, then
 * In progress (empty ones dropped), each { label, rows, groups (by effort or type; null when Group is None, and for
 * decisions grouped by effort: all of them take a minute or three) }. `tagOf(row)` is the row's tag.
 */
export function applyControls(rows, tagOf) {
  const tag = tagSetting(rows.map(tagOf));
  const area = areaSetting(rows);
  const effort = pickFilter(EFFORT_FILTERS, KEYS.effort, rows);
  const waited = pickFilter(WAITED_FILTERS, KEYS.waited, rows);
  const inAll = r => [area, effort, waited].every(f => !f || f.has(r));
  const filtered = filterByTag(filterByKind(rows.filter(inAll), kindSetting(rows)), tag, tagOf);
  const kept = sortRows(filtered, sortSetting());
  const group = groupSetting();
  const section = (label, list, by = GROUP_FN[group]) => ({ label, rows: list, groups: by ? by(list) : null });
  const sections = [section(DECISIONS_GROUP, kept.filter(isDecision), group === 'type' ? groupByKind : null), ...AREAS.map(a => section(a.label, kept.filter(a.has)))].filter(s => s.rows.length);
  // AGE489: keys and selection use the drawn order.
  return { rows: sections.flatMap(s => (s.groups ? s.groups.flatMap(g => g.rows) : s.rows)), sections };
}

const SHORT_TITLE = 'About a marketing short: its sound, video or an answer it needs';
const kindOf = row => [...DECISION_KINDS, ...CHECK_KINDS].find(k => k.slug === row.kind) || CHECK_KINDS[0];
const isDecision = row => DECISION_KINDS.some(k => k.slug === row.kind);

export function kindChip(row) {
  const k = kindOf(row);
  const chip = node('span', `rp-chip ck-kind ck-kind-${k.slug}`, k.label);
  chip.title = isDecision(row) ? 'A decision: answer it here' : row.kind === 'short' ? SHORT_TITLE : 'Worked out from what the checks carry: a clip or still is a look, audio a listen, a project a try in the app';
  return chip;
}

/** The kind chip, plus a Short chip on a decision or In person row that is about a marketing short (PRO236). */
export function kindChips(row) {
  if (!row.short || row.kind === 'short') return [kindChip(row)];
  const short = node('span', 'rp-chip ck-kind ck-kind-short', 'Short');
  short.title = SHORT_TITLE;
  return [kindChip(row), short];
}

export function effortChip(row) {
  const chip = node('span', 'rp-chip ck-effort', effortText(row.minutes));
  chip.title = isDecision(row) ? 'Rough time to decide' : 'Rough time to do the checks still open';
  return chip;
}

/** "Waiting 6 days", or '' for a row with no date. */
export function waitedText(row) {
  const days = daysWaited(row);
  return days === null ? '' : days === 0 ? 'Waiting since today' : `Waiting ${days} day${days === 1 ? '' : 's'}`;
}

/** An answer a run is waiting for says so while its row is still closed; null for any other row. */
export function unblocksChip(row) {
  // A held run and a person waiting for an answer (MAR144) show in the list too, not only on the open card.
  const area = row.card?.tag?.area;
  return area === 'unblocks' || area === 'reply' ? tagChip({ area }) : null;
}

/** PRO159: what a finished row waits for (shared/open-checks.js `waits`; PRO252: the title lists every id). */
export function waitsChip(row) {
  if (!row.waits) return null;
  const chip = node('span', 'rp-chip rp-chip-later ck-finished-chip', row.waits);
  chip.title = row.waitsTitle || row.waits;
  return chip;
}

export function epicChip() {
  const chip = node('span', 'rp-chip rp-chip-later ck-epic-open', 'epic still open');
  chip.title = 'Its epic still has other tickets open';
  return chip;
}

