// home-map-window.js — a group whose areas have a `slot` is laid out like the app's own window (PRO225), so an area
// sits on the map where you see it in the app. Pure: no DOM.
//
//   windowBoxes(areas, view) -> { frame, rule, boxes } | null (no slots, or the view is too small: draw the plain grid)
//      slot [column, row, columns, rows] -> a panel of the window; every column is equally wide. A row that only
//                 holds full-width, one-row slots (a toolbar) is thin; the other rows share the height left.
//      slot "off", or no slot            -> the strip under the window: areas you never see as a panel
//      frame  the window's outline; rule  { x, y, w } the line above the strip (null without a strip)
//      box.form 'panel' | 'flat' (a thin wide row: name left, parts beside it) | 'strip'
//      box.compact  a low view: a flat or strip box is one line; box.side: its counts sit beside its name
//      box.room  { x, y, w, h } left free under the parts: the drawing of the panel goes there (home-map-panels.js)

import { grid } from './home-map-grid.js';

export const MIN_W = 700; // under this size the panels cannot hold their names
export const MIN_H = 380; // the map's own least height, so on a wide enough page the window always shows
const COMPACT_H = 470; // under this height the thin rows and the strip are one line each, so the panels keep their room
const EDGE = 5; // the window's outline sits this far outside its panels
const SEAM = 7; // between panels: they read as one window
const STRIP_GAP = 60; // between boxes off screen: room for an arrow and its verb
const RULE_H = 26; // the line above the strip and its words
const HEAD = 34; // a panel's name row
const WHAT = 18;
const FOOT = 26; // a narrow panel's last row: its counts
const INSET = 12;
const LINE = 21;
const NAME_W = 178; // a flat row's name, left of its parts
const NAME_COUNT_W = 216; // the same with its count beside it (a compact row)
const WIDE = 320; // from here a panel's counts fit beside its name

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const bottomOf = r => r.y + r.h;

/** Top and height of every row, in `h` pixels. */
function rowTops(slots, cols, rows, h, compact) {
  const thin = Array.from({ length: rows }, (_, r) => {
    const here = slots.filter(s => r >= s[1] && r < s[1] + s[3]);
    return here.length > 0 && here.every(s => s[3] === 1 && s[2] === cols);
  });
  const thinH = compact ? 36 : clamp(Math.round(h * 0.11), 56, 66);
  const nThin = thin.filter(Boolean).length;
  const rest = (h - (rows - 1) * SEAM - nThin * thinH) / Math.max(1, rows - nThin);
  const tops = [];
  let y = 0;
  for (let r = 0; r < rows; r++) {
    const rh = thin[r] ? thinH : rest;
    tops.push({ y, h: rh });
    y += rh + SEAM;
  }
  return tops;
}

const minisOf = (kids, g) => ({
  minis: g.rects.map((r, i) => ({ id: kids[i].id, box: kids[i], rect: r })), more: g.more, moreRect: g.moreRect,
});

/** A list of parts, one per line, when every one fits. */
function column(n, r) {
  const g = n ? grid(n, r, { gap: 4, minW: r.w, minH: 22, maxH: 30, aspect: 6 }) : null;
  return g && !g.more ? g : null;
}

/** How each panel arranges its parts inside `r`. */
function arrange(panel, n, r) {
  if (panel === 'list' || panel === 'chat') return column(n, r) || grid(n, r, { gap: 4, minW: 92, minH: 22, maxH: 30, aspect: 5 });
  if (panel === 'canvas') return grid(n, r, { gap: 16, minW: 104, minH: 26, maxH: 34, aspect: 4 }); // wide gaps: wires run there
  if (panel === 'tracks') {
    const g = grid(n, r, { gap: 5, minW: 100, minH: 22, maxH: 30, aspect: 5 });
    const ys = [...new Set(g.rects.map(x => x.y))];
    const shift = x => ({ ...x, x: x.x + (ys.indexOf(x.y) % 2 ? 18 : 0), w: x.w - 18 }); // clips do not line up across tracks
    return { ...g, rects: g.rects.map(shift), moreRect: g.moreRect && shift(g.moreRect) };
  }
  return grid(n, r, { minW: 92, minH: 26, maxH: 34, aspect: 4 });
}

function panelBox(box, rect, compact) {
  const kids = box.parts || [];
  const wide = rect.w >= WIDE;
  const inner = (what) => {
    const top = (compact ? 31 : HEAD) + (what ? WHAT : 0) + (box.panel === 'tracks' ? (compact ? 10 : 14) : 0); // the timeline's ruler
    const left = INSET + (box.panel === 'tracks' ? 18 : 0); // and its track heads
    return { x: rect.x + left, y: rect.y + top, w: Math.max(0, rect.w - left - INSET), h: Math.max(0, rect.h - top - (wide ? 8 : FOOT)) };
  };
  // The one-line `what` only shows when it costs no part its place.
  const without = arrange(box.panel, kids.length, inner(false));
  const withWhat = arrange(box.panel, kids.length, inner(true));
  const showWhat = !!box.what && rect.w >= 170 && withWhat.more <= without.more && inner(true).h >= 40;
  const body = inner(showWhat);
  const g = showWhat ? withWhat : without;
  const used = Math.max(body.y, ...[...g.rects, g.moreRect].filter(Boolean).map(r => bottomOf(r) + 8));
  const room = { x: body.x, y: used, w: body.w, h: Math.max(0, bottomOf(body) - used) };
  return {
    form: 'panel', wide, side: wide, showWhat, body, ...minisOf(kids, g), room, lines: room.h >= (kids.length ? 2 * LINE : LINE) ? room : null,
  };
}

function flatBox(box, rect, compact) {
  const kids = box.parts || [];
  const nameW = compact ? NAME_COUNT_W : NAME_W;
  const body = { x: rect.x + nameW, y: rect.y + 5, w: Math.max(0, rect.w - nameW - 10), h: rect.h - 10 };
  // One row, like a toolbar, when every name fits in it; else two.
  const one = kids.length * (118 + 4) - 4 <= body.w;
  const g = grid(kids.length, one ? { ...body, h: Math.min(30, body.h) } : body, { gap: 4, minW: 106, minH: 21, maxH: 30, aspect: 9 });
  const rows = g.rects.length ? Math.max(...[...g.rects, g.moreRect].filter(Boolean).map(bottomOf)) - body.y : 0;
  const drop = Math.floor((body.h - rows) / 2); // centred in the row
  const down = r => r && { ...r, y: r.y + drop, w: Math.min(r.w, 190) };
  const placed = { ...g, rects: g.rects.map(down), moreRect: down(g.moreRect) };
  return { form: 'flat', compact, side: compact, showWhat: !kids.length && !!box.what, body, ...minisOf(kids, placed), room: null, lines: null };
}

function stripBox(box, rect, compact) {
  const kids = box.parts || [];
  const base = { form: 'strip', compact, side: true, showWhat: false, room: null, lines: null };
  if (compact) return { ...base, body: null, minis: [], more: kids.length, moreRect: null }; // its label says how many parts
  const body = { x: rect.x + INSET, y: rect.y + 32, w: Math.max(0, rect.w - 2 * INSET), h: Math.max(0, rect.h - 40) };
  const g = grid(kids.length, body, { gap: 5, minW: 100, minH: 22, maxH: 28, aspect: 4 });
  return { ...base, body, ...minisOf(kids, g) };
}

export function windowBoxes(areas, view) {
  const placed = areas.filter(a => Array.isArray(a.slot));
  if (!placed.length || view.w < MIN_W - 16 || view.h < MIN_H - 16) return null;
  const off = areas.filter(a => !Array.isArray(a.slot));
  const cols = Math.max(...placed.map(a => a.slot[0] + a.slot[2]));
  const rows = Math.max(...placed.map(a => a.slot[1] + a.slot[3]));
  const compact = view.h < COMPACT_H - 16;
  const stripH = off.length ? (compact ? 36 : clamp(Math.round(view.h * 0.135), 62, 98)) : 0;
  const frame = { x: view.x, y: view.y, w: view.w, h: view.h - (off.length ? stripH + RULE_H : 0) };
  const inside = { x: frame.x + EDGE, y: frame.y + EDGE, w: frame.w - 2 * EDGE, h: frame.h - 2 * EDGE };
  const tops = rowTops(placed.map(a => a.slot), cols, rows, inside.h, compact);
  const unit = (inside.w + SEAM) / cols;
  const rectOf = ([c, r, cs, rs]) => {
    const x = Math.round(inside.x + c * unit);
    const y = Math.round(inside.y + tops[r].y);
    const last = tops[r + rs - 1];
    return { x, y, w: Math.round(inside.x + (c + cs) * unit - SEAM) - x, h: Math.round(inside.y + last.y + last.h) - y };
  };
  const full = s => s[3] === 1 && s[2] === cols;
  const common = (box, rect) => ({ id: box.id, box, rect, panel: box.panel || null, kids: (box.parts || []).length });
  // The config's order, as everywhere else on the map: Tab stops and the arrow list follow it.
  const boxes = areas.map((box) => {
    if (Array.isArray(box.slot)) {
      const rect = rectOf(box.slot);
      return { ...common(box, rect), ...(full(box.slot) ? flatBox : panelBox)(box, rect, compact) };
    }
    const w = Math.floor((view.w - (off.length - 1) * STRIP_GAP) / off.length);
    const rect = { x: view.x + off.indexOf(box) * (w + STRIP_GAP), y: bottomOf(view) - stripH, w, h: stripH };
    return { ...common(box, rect), panel: null, ...stripBox(box, rect, compact) };
  });
  return { frame, rule: off.length ? { x: view.x, y: bottomOf(frame) + 5, w: view.w } : null, boxes };
}
