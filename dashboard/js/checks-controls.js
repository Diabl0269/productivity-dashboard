// checks-controls.js — AGE472: the Checks page's own controls (Group, Sort, epic-progress and type chips, Tag) and the chips each row
// carries (kind, effort, epic still open). AGE489: rows are page items (checks, questions, merges, readings, picks). One setting per browser each (localStorage `checks.*`); the Lanes
// "For you" tag filter (`forYou.tag`) is a different setting and stays untouched. Rules: shared/check-effort.js.

import { kindCounts, filterByKind, sortRows, groupByKind, effortText, CHECK_KINDS, DECISION_KINDS } from '../../shared/check-effort.js';
import { tagCounts, filterByTag } from '../../shared/ask-tags.js';

const KEYS = { group: 'checks.group', sort: 'checks.sort', kind: 'checks.kind', tag: 'checks.tag', area: 'checks.area' };
// PRO227: the two outer areas under Decisions. `has` picks a check row's area; decisions belong to neither.
const AREAS = [
  { slug: 'done', label: 'Fully done', has: r => r.type === 'check' && r.fullyDone },
  { slug: 'partial', label: 'In progress', has: r => r.type === 'check' && !r.fullyDone },
];
const GROUPS = [['effort', 'Effort'], ['none', 'None']];
const SORT_OPTIONS = [['shortest', 'Shortest first'], ['oldest', 'Oldest first'], ['newest', 'Newest first']];

function get(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
function set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage off: the choice lasts for this visit */ } }

const node = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
};

const groupSetting = () => (get(KEYS.group) === 'none' ? 'none' : 'effort');
const sortSetting = () => (SORT_OPTIONS.some(([v]) => v === get(KEYS.sort)) ? get(KEYS.sort) : 'shortest');
/** The saved type, or '' when no row carries it any more (a stale choice must not hide everything). */
const kindSetting = rows => (filterByKind(rows, get(KEYS.kind)).length ? get(KEYS.kind) : '');
const tagSetting = tags => (tags.some(t => t?.area && t.area === get(KEYS.tag)) ? get(KEYS.tag) : '');

/** The saved area, or '' when no row is in it any more. */
const areaSetting = rows => AREAS.find(a => a.slug === get(KEYS.area) && rows.some(a.has)) || null;

/** Forget the area, type and tag choices ("Show all" after a filter left nothing). */
export function resetFilters() { set(KEYS.area, ''); set(KEYS.kind, ''); set(KEYS.tag, ''); }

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
      b.addEventListener('click', () => { set(KEYS.area, slug); redraw?.({ focusArea: slug || 'all' }); });
      areaBar.appendChild(b);
    }
    bar.appendChild(areaBar);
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
    b.addEventListener('click', () => { set(KEYS.kind, slug); redraw?.({ focusKind: slug || 'all' }); });
    types.appendChild(b);
  };
  add('', 'All', rows.length);
  kindCounts(rows).forEach(c => add(c.slug, c.label, c.count));
  bar.appendChild(types);
  const areas = tagCounts(tags);
  if (areas.length) {
    const options = [['', 'All'], ...areas.map(a => [a.slug, `${a.label} (${a.count})`])];
    bar.appendChild(selectField('Tag', 'tag', options, tagSetting(tags), save(KEYS.tag, 'tag')));
  }
  return bar;
}

/**
 * { rows (filtered, in drawn order), sections }. Sections are drawn top to bottom: Decisions, then Fully done, then
 * In progress (empty ones dropped), each { label (null for Decisions), rows, groups (by kind, or null when Group is
 * None) }. `tagOf(row)` is the row's tag.
 */
export function applyControls(rows, tagOf) {
  const tag = tagSetting(rows.map(tagOf));
  const area = areaSetting(rows);
  const filtered = filterByTag(filterByKind(area ? rows.filter(area.has) : rows, kindSetting(rows)), tag, tagOf);
  const kept = sortRows(filtered, sortSetting());
  const grouped = groupSetting() !== 'none';
  const section = (label, list) => ({ label, rows: list, groups: grouped ? groupByKind(list) : null });
  const sections = [section(null, kept.filter(isDecision)), ...AREAS.map(a => section(a.label, kept.filter(a.has)))].filter(s => s.rows.length);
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

export function epicChip() {
  const chip = node('span', 'rp-chip rp-chip-later ck-epic-open', 'epic still open');
  chip.title = 'Its epic still has other tickets open';
  return chip;
}

/** The chips of a row, in order (epic chip only when its epic is open). */
export const rowChips = row => [...kindChips(row), effortChip(row), ...(row.epicOpen ? [epicChip()] : [])];
