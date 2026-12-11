// home-lanes-filter.js (PRO148) — the filter row of Home > Lanes: a text box (`/` focuses it), State chips with counts
// (toggles), a Lane menu and a Model menu. The same controls as the Tickets bar (home-tickets-bar.js `select`, the
// `.ht-*` classes), built fresh on every draw from the filter and what the page holds; the page keeps focus through
// the redraw by each control's data-hm-key. The rules (what passes, the words) are shared/lanes-filter.js.

import { LANE_STATES, LANE_STATE_LABELS } from '../../shared/lanes-filter.js';
import { select } from './home-tickets-bar.js';
import { stateChipClass, el } from './home-tickets-row.js';

const fmt = n => n.toLocaleString('en-US');

/**
 * @param {{ f: object, counts: object, lanes: string[][], models: string[], on: { onChange(patch), onLeave() } }} o
 *   f: the filter; counts: { [state]: n }; lanes: [[slug, name]]; models: tiers
 */
export function renderFilterRow({ f, counts, lanes, models, on }) {
  const row = el('div', 'ht-bar-row hl-filters');
  row.setAttribute('role', 'search');
  row.setAttribute('aria-label', 'Filter the Lanes page');

  const search = el('input', 'ht-search hl-search');
  search.type = 'search';
  search.placeholder = 'Filter by id or title  ( / )';
  search.setAttribute('aria-label', 'Filter the Lanes page by id or title. Press slash to jump here.');
  search.dataset.hmKey = 'hl-search';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.value = f.text;
  search.addEventListener('input', () => on.onChange({ text: search.value }, { debounce: true }));
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (search.value) { search.value = ''; on.onChange({ text: '' }); } else on.onLeave();
  });

  const chips = el('div', 'ht-states hl-states');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Filter by state');
  const chip = (state, label, n, pressed, patch) => {
    const b = el('button', `ht-fchip ${state === 'all' ? 'rp-chip rp-chip-later' : stateChipClass(state)}`);
    b.type = 'button';
    b.dataset.hmKey = `hl-state-${state}`;
    b.dataset.state = state;
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    b.setAttribute('aria-label', `${label}: ${fmt(n)}`);
    b.append(el('span', 'ht-fchip-name', label), el('span', 'ht-fchip-count', fmt(n)));
    b.addEventListener('click', () => on.onChange(patch));
    chips.appendChild(b);
  };
  chip('all', 'All', counts.all, f.states.length === 0, { states: [] });
  for (const s of LANE_STATES) chip(s, LANE_STATE_LABELS[s], counts[s], f.states.includes(s), { toggleState: s });

  const withCurrent = (options, value) => (value && !options.some(([v]) => v === value) ? [...options, [value, value]] : options);
  const lane = select('Lane', 'hl-lane-sel', [['', 'All lanes'], ...withCurrent(lanes, f.lane)], value => on.onChange({ lane: value }));
  lane.select.value = f.lane;
  const model = select('Model', 'hl-model-sel', [['', 'All models'], ...withCurrent(models.map(m => [m, m]), f.model)], value => on.onChange({ model: value }));
  model.select.value = f.model;

  row.append(search, chips, lane.wrap, model.wrap);
  return { el: row, search };
}
