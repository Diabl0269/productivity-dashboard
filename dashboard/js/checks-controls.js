// checks-controls.js — AGE472: the Checks page's own controls (Group, Sort, type chips, Tag) and the chips each row
// carries (kind, effort, epic still open). AGE489: rows are page items (checks, questions, merges, readings, picks). One setting per browser each (localStorage `checks.*`); the Lanes
// "For you" tag filter (`forYou.tag`) is a different setting and stays untouched. Rules: shared/check-effort.js.

import { kindCounts, filterByKind, sortRows, groupByKind, effortText, CHECK_KINDS, DECISION_KINDS } from '../../shared/check-effort.js';
import { tagCounts, filterByTag } from '../../shared/ask-tags.js';

const KEYS = { group: 'checks.group', sort: 'checks.sort', kind: 'checks.kind', tag: 'checks.tag' };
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
const kindSetting = rows => (rows.some(r => r.kind === get(KEYS.kind)) ? get(KEYS.kind) : '');
const tagSetting = tags => (tags.some(t => t?.area && t.area === get(KEYS.tag)) ? get(KEYS.tag) : '');

/** Forget the type and tag choices ("Show all" after a filter left nothing). */
export function resetFilters() { set(KEYS.kind, ''); set(KEYS.tag, ''); }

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

/** { rows (filtered and sorted), groups (by kind, or null when Group is None) }. `tagOf(row)` is the row's tag. */
export function applyControls(rows, tagOf) {
  const tag = tagSetting(rows.map(tagOf));
  const kept = sortRows(filterByTag(filterByKind(rows, kindSetting(rows)), tag, tagOf), sortSetting());
  const groups = groupSetting() === 'none' ? null : groupByKind(kept);
  // AGE489: the Decisions group comes first whatever its minutes, so `rows` follows the groups when there are any (keys and selection use this order).
  return { rows: groups ? groups.flatMap(g => g.rows) : kept, groups };
}

const kindOf = row => [...DECISION_KINDS, ...CHECK_KINDS].find(k => k.slug === row.kind) || CHECK_KINDS[0];
const isDecision = row => DECISION_KINDS.some(k => k.slug === row.kind);

export function kindChip(row) {
  const k = kindOf(row);
  const chip = node('span', `rp-chip ck-kind ck-kind-${k.slug}`, k.label);
  chip.title = isDecision(row) ? 'A decision: answer it here' : 'Worked out from what the checks carry: a clip or still is a look, audio a listen, a project a try in the app';
  return chip;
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

/** The three chips of a row, in order (epic chip only when its epic is open). */
export const rowChips = row => [kindChip(row), effortChip(row), ...(row.epicOpen ? [epicChip()] : [])];
