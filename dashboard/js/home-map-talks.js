// home-map-talks.js — the inspector's "Talks to" tab (AGE409): for the selected box (or the whole system), who it
// talks to, in plain words, one row per neighbour with the verbs the config's cables give it. Clicking a name
// selects that neighbour. Pure reading: the numbers and the arrows live in home-map-draw.js and home-map-cables.js.

import { registerInspectorTab } from './home-state.js';
import { chainOf } from './home-map-layout.js';
import { linksOf } from '../../shared/home-map-links.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const selectedId = ctx => { const w = ctx.selection(); return w.part || w.area || w.group || null; };

const WAY = (row) => (row.out && row.in ? 'Both ways' : row.out ? 'Sends to' : 'Gets from');

function renderRow(row, ctx) {
  const li = el('li', 'hmt-row');
  const top = el('div', 'hmt-top');
  top.appendChild(el('span', 'hmt-way', WAY(row)));
  const pick = el('button', 'hmt-pick', row.name);
  pick.type = 'button';
  pick.addEventListener('click', () => ctx.setSelection(row.id));
  top.appendChild(pick);
  li.appendChild(top);
  const ul = el('ul', 'hmt-lines');
  for (const line of row.lines) ul.appendChild(el('li', '', line));
  li.appendChild(ul);
  return li;
}

function render(root, ctx) {
  const config = ctx.config();
  if (!config) {
    root.appendChild(el('p', 'hm-muted', ctx.home() ? 'This project has no map yet.' : 'Loading the map...'));
    return;
  }
  const id = selectedId(ctx);
  const box = id ? chainOf(config, id).pop() : null;
  const wrap = el('div', 'hmt');
  wrap.appendChild(el('h3', 'hmt-title', box ? box.name : 'The whole system'));
  if (box?.what) wrap.appendChild(el('p', 'hmt-what', box.what));
  // The whole system: the top-level groups' links with each other.
  const rows = box
    ? linksOf(config, box.id)
    : (config.groups || []).flatMap(g => linksOf(config, g.id).map(r => ({ ...r, name: `${g.name} → ${r.name}` })));
  if (!rows.length) {
    wrap.appendChild(el('p', 'hm-muted', box ? `${box.name} does not talk to any other box on the map.` : 'No connections are drawn on this map.'));
  } else {
    const list = el('ul', 'hmt-list');
    for (const row of rows) list.appendChild(renderRow(row, ctx));
    wrap.appendChild(list);
  }
  root.appendChild(wrap);
}

registerInspectorTab({ id: 'talks', label: 'Talks to', render });
