// home-map-layout.js — where every box of the Home map goes (PRO39). Pure: no DOM, so it is tested in node.
//
// The map always lays itself out for the size of the view, at every level, from the config's order. The `box`
// coordinates a config may carry are not used: they come from an older flat drawing, parts never have them,
// and boxes drawn for one size cannot hold labels that are laid out again at each zoom level.
//
//   zoomFor(config, boxId|null)           -> the box whose children the map shows for that selection (null = system)
//   layoutLevel(config, zoomId, W, H, { rest }) -> { zoom, kind, boxes: [{ id, box, rect, showWhat, body, minis, more }] }
//      kind 'system': the groups as a few large boxes with wide gaps for labelled arrows (AGE408); a group with
//                     `chip` is one small chip under them. Areas show when you click a group.
//      kind 'group':  a group's areas, large, each with its parts as minis; an area with `fold` is a chip (AGE406)
//      kind 'area':   an area's parts, large (leaves: their body lists open epics)
//                  When its areas have a `slot` and the view is big enough, they are laid out as the parts of an app
//                  window instead (home-map-window.js, PRO225); `window` then holds { frame, rule }.
//   nearestBox(boxes, fromId, dir)        -> id of the nearest box in that direction ('left'|'right'|'up'|'down')
//   rectsFor(layout)                      -> Map(id -> rect) for main boxes and minis (cables, zoom anchors)

import { GAP, treemap, grid } from './home-map-grid.js';
import { windowBoxes } from './home-map-window.js';

export { treemap, grid };
export const PAD = 8; // room for the focus ring at the edges
const HEAD = 62; // name row + stats row
const WHAT = 20; // the one-line `what`
const INSET = 12;
export const LINE = 21; // one open-epic line
export const CHIP_H = 40; // a chip: a box folded away from the main grid
const FOOT = 24; // the "click to open" line at the foot of a top-level box

const kidsOf = box => box?.areas || box?.parts || [];

/** Find a box and its parent chain: [group, area?, part?]. */
export function chainOf(config, boxId) {
  for (const g of config?.groups || []) {
    if (g.id === boxId) return [g];
    for (const a of g.areas || []) {
      if (a.id === boxId) return [g, a];
      for (const p of a.parts || []) if (p.id === boxId) return [g, a, p];
    }
  }
  return [];
}

export function zoomFor(config, boxId) {
  const chain = chainOf(config, boxId);
  if (!chain.length) return null;
  const box = chain[chain.length - 1];
  if (kidsOf(box).length && chain.length < 3) return box.id;
  return chain.length > 1 ? chain[chain.length - 2].id : null;
}

const KIND = ['system', 'group', 'area'];

/** The gap between top-level boxes: wide enough for an arrow and its label. */
export function systemGap(W) { return Math.max(70, Math.min(170, Math.round(W * 0.13))); }

/** Main boxes of a level: a treemap of groups (weighted by their areas) at the top, a grid below. */
function mainRects(kind, boxes, stage) {
  if (kind === 'system') return treemap(boxes.map(b => Math.max(1, kidsOf(b).length)), stage, systemGap(stage.w));
  const leaf = kind === 'area';
  const g = grid(boxes.length, stage, { gap: GAP, minW: 150, minH: leaf ? 96 : 120, aspect: leaf ? 1.7 : 1.25 });
  if (!g.more) return g.rects;
  // Too many to fit at the minimum size: fall back to the treemap, which always fits every box.
  return treemap(boxes.map(() => 1), stage);
}

export function layoutLevel(config, zoomId, W, H, { rest = null } = {}) {
  const chain = zoomId ? chainOf(config, zoomId) : [];
  const zoom = chain.length ? chain[chain.length - 1] : null;
  const kind = KIND[chain.length] || 'area';
  // At the area level, `rest` ({ id, name, what }) adds one more leaf for the area's own epics (on none of its parts).
  const all = [...(zoom ? kidsOf(zoom) : (config?.groups || [])), ...(kind === 'area' && rest ? [{ ...rest, rest: true }] : [])];
  const view = { x: PAD, y: PAD, w: Math.max(0, W - 2 * PAD), h: Math.max(0, H - 2 * PAD) };
  const win = kind === 'group' ? windowBoxes(all, view) : null;
  if (win) return { zoom: zoom.id, kind, W, H, boxes: win.boxes, window: { frame: win.frame, rule: win.rule } };
  // Chips (a group with `chip` at the top, an area with `fold` inside a group) leave the main grid for a strip
  // along the bottom; when nothing else would be left, they stay in the grid.
  const isChip = b => (kind === 'system' && b.chip) || (kind === 'group' && b.fold);
  const chips = all.some(b => !isChip(b)) ? all.filter(isChip) : [];
  const list = all.filter(b => !chips.includes(b));
  const full = view;
  const strip = chips.length > 0 && full.h > CHIP_H + 200;
  const stage = strip ? { ...full, h: full.h - CHIP_H - GAP } : full;
  const rects = mainRects(kind, list, stage);
  const chipW = Math.min(340, Math.floor((full.w - (chips.length - 1) * GAP) / Math.max(1, chips.length)));
  const chipBoxes = chips.map((box, i) => ({
    id: box.id, box, chip: true,
    rect: { x: full.x + i * (chipW + GAP), y: full.y + full.h - CHIP_H, w: chipW, h: CHIP_H },
    showWhat: false, body: null, minis: [], more: 0, moreRect: null, lines: null, kids: kidsOf(box).length,
  }));
  const boxes = list.map((box, i) => {
    const rect = rects[i];
    const showWhat = !!box.what && rect.w >= 200 && rect.h >= HEAD + WHAT + (kind === 'area' ? 24 : kind === 'system' ? FOOT : 40); // a top-level box has no body, only the foot
    const top = HEAD + (showWhat ? WHAT : 0);
    const foot = kind === 'system' && kidsOf(box).length ? FOOT : 0;
    const body = { x: rect.x + INSET, y: rect.y + top, w: Math.max(0, rect.w - 2 * INSET), h: Math.max(0, rect.h - top - INSET - foot) };
    let minis = [];
    let more = 0;
    let moreRect = null;
    const kids = kind === 'area' || kind === 'system' ? [] : kidsOf(box); // the top level shows no areas: click a group (AGE408)
    if (kids.length) {
      const g = grid(kids.length, body, kind === 'system'
        ? { minW: 96, minH: 30, maxH: 52, aspect: 2.6 }
        : { minW: 92, minH: 26, maxH: 34, aspect: 4 });
      minis = g.rects.map((r, j) => ({ id: kids[j].id, box: kids[j], rect: r }));
      more = g.more;
      moreRect = g.moreRect;
    }
    // Where the box lists its open epics: a leaf's whole body, else the room left under its minis (two lines or more).
    let lines = kids.length ? null : body;
    if (kids.length) {
      const used = Math.max(...[...minis.map(m => m.rect), moreRect].filter(Boolean).map(r => r.y + r.h), body.y);
      const free = { x: body.x, y: used + INSET, w: body.w, h: body.y + body.h - used - INSET };
      if (free.h >= 2 * LINE) lines = free;
    }
    return { id: box.id, box, rect, showWhat, body, minis, more, moreRect, lines, kids: kidsOf(box).length };
  });
  return { zoom: zoom ? zoom.id : null, kind, W, H, boxes: [...boxes, ...chipBoxes] };
}

export function rectsFor(layout) {
  const out = new Map();
  for (const b of layout?.boxes || []) {
    out.set(b.id, b.rect);
    for (const m of b.minis) out.set(m.id, m.rect);
  }
  return out;
}

const centre = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/**
 * The nearest box whose centre lies in `dir` from the box `fromId`. Boxes in line with it (they share some of its
 * height for left/right, of its width for up/down) win over any other; among equally near ones the one that shares
 * most does, then the one whose centre is closest to its own (PRO225). null when nothing lies that way.
 */
export function nearestBox(boxes, fromId, dir) {
  const from = boxes.find(b => b.id === fromId);
  if (!from) return boxes[0]?.id ?? null;
  const a = from.rect;
  const ca = centre(a);
  const horiz = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  const found = [];
  for (const b of boxes) {
    if (b.id === fromId) continue;
    const r = b.rect;
    const cb = centre(r);
    const primary = sign * (horiz ? cb.x - ca.x : cb.y - ca.y);
    if (primary <= 1) continue;
    const overlap = horiz
      ? Math.min(a.y + a.h, r.y + r.h) - Math.max(a.y, r.y)
      : Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x);
    // Not in line: it counts only when all of it lies past this box's edge, so Left at the window's left side stays put.
    const past = horiz ? (sign > 0 ? r.x - (a.x + a.w) : a.x - (r.x + r.w)) : (sign > 0 ? r.y - (a.y + a.h) : a.y - (r.y + r.h));
    if (overlap <= 0 && past < 0) continue;
    const off = Math.abs(horiz ? cb.y - ca.y : cb.x - ca.x);
    found.push({ id: b.id, overlap, off, score: overlap > 0 ? primary : primary + 3 * off });
  }
  const inLine = found.filter(f => f.overlap > 0);
  const pool = inLine.length ? inLine : found;
  if (!pool.length) return null;
  const near = Math.min(...pool.map(f => f.score));
  const same = pool.filter(f => f.score <= near + 2); // rounded rects: 2 px apart is the same distance
  const most = Math.max(...same.map(f => f.overlap));
  return same.filter(f => f.overlap >= most - 2).sort((x, y) => x.off - y.off)[0].id;
}

/**
 * AGE411: an arrow key steps to a box this one is connected to when one lies in that direction (the nearest of them),
 * else to the nearest box there is, so every box stays reachable.
 */
export function stepBox(boxes, fromId, dir, linkedIds) {
  const linked = new Set(linkedIds || []);
  const among = boxes.filter(b => b.id === fromId || linked.has(b.id));
  return (linked.size && nearestBox(among, fromId, dir)) || nearestBox(boxes, fromId, dir);
}
