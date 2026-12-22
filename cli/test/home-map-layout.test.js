/**
 * dashboard/js/home-map-layout.js (PRO39): the Home map lays every level out for the view's size. Synthetic maps.
 * Boxes never overlap, stay inside the view, keep the config's order, and minis stay inside their box.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHomeConfig } from '../../shared/home-config.js';
import {
  layoutLevel, zoomFor, treemap, grid, nearestBox, stepBox, rectsFor, PAD, CHIP_H, systemGap,
} from '../../dashboard/js/home-map-layout.js';

const parts = (prefix, n) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-p${i}`, name: `${prefix} part ${i}` }));
const { config } = normalizeHomeConfig({
  version: 1,
  groups: [
    { id: 'shop', name: 'Shop floor', areas: [
      { id: 'counter', name: 'Counter', parts: parts('counter', 9) },
      { id: 'web', name: 'Website', what: 'Orders and the menu online.', parts: parts('web', 3) },
      { id: 'display', name: 'Display case' },
    ] },
    { id: 'kitchen', name: 'Kitchen', areas: [{ id: 'oven', name: 'Oven', parts: parts('oven', 2) }] },
    { id: 'office', name: 'Office', areas: [] },
  ],
});

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r, o) => r.x >= o.x - 0.5 && r.y >= o.y - 0.5 && r.x + r.w <= o.x + o.w + 0.5 && r.y + r.h <= o.y + o.h + 0.5;

function sane(layout, W, H) {
  const view = { x: PAD, y: PAD, w: W - 2 * PAD, h: H - 2 * PAD };
  layout.boxes.forEach((b, i) => {
    assert.ok(b.rect.w > 0 && b.rect.h > 0, `${b.id} has a size`);
    assert.ok(inside(b.rect, view), `${b.id} inside the view`);
    for (const c of layout.boxes.slice(i + 1)) assert.ok(!overlap(b.rect, c.rect), `${b.id} and ${c.id} overlap`);
    b.minis.forEach((m, j) => {
      assert.ok(inside(m.rect, b.rect), `mini ${m.id} inside ${b.id}`);
      for (const n of b.minis.slice(j + 1)) assert.ok(!overlap(m.rect, n.rect), `minis ${m.id} and ${n.id} overlap`);
    });
  });
}

test('zoomFor: a box with children is zoomed into; a leaf shows its parent level', () => {
  assert.equal(zoomFor(config, null), null);
  assert.equal(zoomFor(config, 'shop'), 'shop');
  assert.equal(zoomFor(config, 'office'), null, 'a group with no areas is a leaf of the top level');
  assert.equal(zoomFor(config, 'counter'), 'counter');
  assert.equal(zoomFor(config, 'display'), 'shop', 'an area with no parts is a leaf of its group');
  assert.equal(zoomFor(config, 'counter-p3'), 'counter');
  assert.equal(zoomFor(config, 'nope'), null);
});

test('every level at 700, 1100 and 1500 wide: inside the view, no overlaps, config order kept', () => {
  for (const [W, H] of [[700, 420], [1100, 600], [1500, 760]]) {
    const top = layoutLevel(config, null, W, H);
    assert.equal(top.kind, 'system');
    assert.deepEqual(top.boxes.map(b => b.id), ['shop', 'kitchen', 'office']);
    sane(top, W, H);
    const shop = top.boxes.find(b => b.id === 'shop');
    assert.deepEqual(shop.minis, [], 'the top level shows no areas: click a group to open them (AGE408)');
    assert.equal(shop.kids, 3, 'but still says how many it holds');
    const group = layoutLevel(config, 'shop', W, H);
    assert.equal(group.kind, 'group');
    sane(group, W, H);
    const counter = group.boxes.find(b => b.id === 'counter');
    assert.equal(counter.minis.length + counter.more, 9, 'every part is a mini or counted in "+N more"');
    const area = layoutLevel(config, 'counter', W, H);
    assert.equal(area.kind, 'area');
    assert.equal(area.boxes.length, 9);
    sane(area, W, H);
    assert.ok(area.boxes.every(b => b.minis.length === 0), 'parts are leaves');
  }
});

test('a bigger group gets a bigger box at the top level', () => {
  const top = layoutLevel(config, null, 1200, 700);
  const size = id => { const r = top.boxes.find(b => b.id === id).rect; return r.w * r.h; };
  assert.ok(size('shop') > size('kitchen'));
});

test('`what` shows only when the box has room for it', () => {
  const roomy = layoutLevel(config, 'shop', 1400, 800).boxes.find(b => b.id === 'web');
  assert.equal(roomy.showWhat, true);
  assert.equal(layoutLevel(config, 'shop', 1400, 800).boxes.find(b => b.id === 'counter').showWhat, false, 'no `what` in the config');
});

test('a top-level box shows its `what` when name, what and foot fit (a 110px box)', () => {
  const { config: c } = normalizeHomeConfig({ version: 1, groups: [
    { id: 'a', name: 'A', what: 'Plain words.', areas: [{ id: 'a1', name: 'A1' }] },
    { id: 'b', name: 'B', what: 'More plain words.', areas: [{ id: 'b1', name: 'B1' }] },
  ] });
  const top = layoutLevel(c, null, 300, 320); // two boxes stacked, each 117px high (the old rule wanted 122)
  assert.ok(top.boxes.every(b => b.rect.h < 122 && b.rect.h >= 106 && b.showWhat));
});

test('treemap keeps order and fills the rect; grid keeps tiles at least the minimum size', () => {
  const r = treemap([3, 1, 1], { x: 0, y: 0, w: 1000, h: 600 }, 10);
  assert.equal(r.length, 3);
  assert.ok(r[0].x === 0 && r[0].y === 0);
  const g = grid(5, { x: 0, y: 0, w: 400, h: 100 }, { minW: 92, minH: 26, aspect: 3 });
  assert.equal(g.rects.length + g.more, 5);
  assert.ok(g.rects.every(t => t.w >= 92 && t.h >= 26));
  const tight = grid(40, { x: 0, y: 0, w: 200, h: 60 }, { minW: 92, minH: 26 });
  assert.ok(tight.more > 0 && tight.moreRect, 'what does not fit is counted in a "+N more" tile');
  assert.deepEqual(grid(3, { x: 0, y: 0, w: 50, h: 10 }).rects, []);
});

test('nearestBox moves by geometry, preferring boxes in line', () => {
  const boxes = [
    { id: 'a', rect: { x: 0, y: 0, w: 100, h: 100 } },
    { id: 'b', rect: { x: 120, y: 0, w: 100, h: 100 } },
    { id: 'c', rect: { x: 0, y: 120, w: 100, h: 100 } },
    { id: 'd', rect: { x: 120, y: 120, w: 100, h: 100 } },
  ];
  assert.equal(nearestBox(boxes, 'a', 'right'), 'b');
  assert.equal(nearestBox(boxes, 'a', 'down'), 'c');
  assert.equal(nearestBox(boxes, 'd', 'up'), 'b');
  assert.equal(nearestBox(boxes, 'd', 'left'), 'c');
  assert.equal(nearestBox(boxes, 'a', 'left'), null);
  assert.equal(nearestBox(boxes, 'zzz', 'left'), 'a');
});

test('`rest` adds one leaf for the area\'s own epics at the area level only, without touching the config', () => {
  const rest = { id: 'web#rest', name: 'Whole area' };
  const l = layoutLevel(config, 'web', 1100, 600, { rest });
  assert.deepEqual(l.boxes.map(b => b.id), ['web-p0', 'web-p1', 'web-p2', 'web#rest']);
  sane(l, 1100, 600);
  assert.equal(config.groups[0].areas[1].parts.length, 3);
  assert.equal(layoutLevel(config, 'shop', 1100, 600, { rest }).boxes.length, 3);
});

test('a box lists open epics in its body (leaf) or under its minis when two lines fit there', () => {
  const top = layoutLevel(config, null, 1200, 700);
  for (const b of top.boxes) {
    if (!b.lines) continue;
    assert.ok(b.lines.h >= 42 && inside(b.lines, b.rect), `${b.id} lines inside`);
    for (const m of b.minis) assert.ok(!overlap(m.rect, b.lines), `${b.id} lines clear of ${m.id}`);
  }
  assert.ok(top.boxes.find(b => b.id === 'kitchen').lines, 'one area leaves room for epics');
  const area = layoutLevel(config, 'counter', 1100, 600);
  assert.ok(area.boxes.every(b => b.lines === b.body));
});

test('rectsFor holds main boxes and minis (zoom anchors)', () => {
  const rects = rectsFor(layoutLevel(config, null, 1200, 700));
  assert.ok(rects.has('shop') && !rects.has('counter'), 'the top level has groups only (AGE408)');
  const group = rectsFor(layoutLevel(config, 'shop', 1200, 700));
  assert.ok(group.has('counter') && group.has('counter-p0'));
});

test('a config with services, cables and boxes everywhere does not change the layout rules', () => {
  const { config: withExtras } = normalizeHomeConfig({
    version: 1,
    groups: [{ id: 'g', name: 'G', box: [0, 0, 10, 10], areas: [{ id: 'a', name: 'A', box: [5, 5, 1, 1] }, { id: 'b', name: 'B', box: [5, 5, 1, 1] }] }],
    cables: [{ from: 'a', to: 'b' }],
    services: [{ id: 's', name: 'S', what: 'a service' }],
  });
  const l = layoutLevel(withExtras, 'g', 900, 500);
  sane(l, 900, 500);
  assert.equal(l.boxes.length, 2);
});

// AGE406 / AGE408: a group with `chip` and an area with `fold` leave the grid for a chip along the bottom.
const { config: chipped } = normalizeHomeConfig({
  version: 1,
  groups: [
    { id: 'app', name: 'Your app', areas: [
      { id: 'a1', name: 'One', parts: parts('a1', 2) },
      { id: 'a2', name: 'Two' },
      { id: 'misc', name: 'Everything else', fold: true, parts: parts('misc', 5) },
      { id: 'empty', name: 'Empty', fold: true },
    ] },
    { id: 'web', name: 'Website', areas: [{ id: 'w1', name: 'Home page' }] },
    { id: 'ops', name: 'Running the company', chip: true, areas: [{ id: 'o1', name: 'Tools' }] },
  ],
});

test('a `chip` group is one chip under the top-level boxes, after them in the box list', () => {
  for (const [W, H] of [[900, 520], [1500, 760]]) {
    const top = layoutLevel(chipped, null, W, H);
    sane(top, W, H);
    assert.deepEqual(top.boxes.map(b => b.id), ['app', 'web', 'ops']);
    const chip = top.boxes[2];
    assert.equal(chip.chip, true);
    assert.equal(chip.rect.h, CHIP_H);
    assert.ok(top.boxes.slice(0, 2).every(b => !b.chip && b.rect.y + b.rect.h <= chip.rect.y), 'the boxes sit above the chip');
    assert.ok(top.boxes.slice(0, 2).every(b => b.minis.length === 0));
  }
});

test('the top-level gap grows with the view so a label fits between boxes', () => {
  assert.equal(systemGap(300), 70);
  assert.equal(systemGap(2000), 170);
  const top = layoutLevel(chipped, null, 1200, 700);
  const [a, b] = top.boxes;
  assert.ok(b.rect.x - (a.rect.x + a.rect.w) >= 70 || b.rect.y - (a.rect.y + a.rect.h) >= 70, 'the two boxes are a gap apart');
});

test('a `fold` area is a chip inside its group; zooming into it still shows its parts', () => {
  const group = layoutLevel(chipped, 'app', 1200, 700);
  sane(group, 1200, 700);
  assert.deepEqual(group.boxes.map(b => b.id), ['a1', 'a2', 'misc', 'empty']);
  assert.deepEqual(group.boxes.filter(b => b.chip).map(b => b.id), ['misc', 'empty']);
  assert.equal(group.boxes.find(b => b.id === 'misc').kids, 5);
  assert.equal(zoomFor(chipped, 'misc'), 'misc');
  assert.equal(layoutLevel(chipped, 'misc', 1200, 700).boxes.length, 5);
});

test('chips stay in the grid when every box is a chip, and when the view is too short for a strip', () => {
  const { config: allChips } = normalizeHomeConfig({ version: 1, groups: [{ id: 'g', name: 'G', chip: true, areas: [] }] });
  const top = layoutLevel(allChips, null, 900, 500);
  assert.equal(top.boxes.length, 1);
  assert.ok(!top.boxes[0].chip, 'nothing else to sit under: an ordinary box');
  const short = layoutLevel(chipped, null, 900, 200);
  assert.equal(short.boxes.length, 3);
  assert.ok(short.boxes.every(b => b.rect.w > 0 && b.rect.h > 0));
});

test('the config keeps `chip`, `fold` and a cable `summary` through normalisation', () => {
  assert.equal(chipped.groups[2].chip, true);
  assert.equal(chipped.groups[0].areas[2].fold, true);
  assert.equal('chip' in chipped.groups[0], false, 'absent unless set');
  const { config: c, errors } = normalizeHomeConfig({
    version: 1, groups: [{ id: 'g', name: 'G', areas: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }],
    cables: [{ from: 'a', to: 'b', label: 'asks', summary: 'asks it' }],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(c.cables[0], { from: 'a', to: 'b', path: null, label: 'asks', summary: 'asks it' });
});

// PRO225: a group whose areas have a `slot` is laid out like the app's window. A made-up drawing program.
const windowGroup = (change = a => a) => ({
  version: 1,
  groups: [{ id: 'app', name: 'Your app', areas: [
    { id: 'tablet', name: 'Drawing tablet', slot: 'off', parts: parts('tablet', 6) },
    { id: 'helper', name: 'Helper chat', what: 'Ask for a drawing.', slot: [15, 1, 5, 3], panel: 'chat', parts: parts('helper', 6) },
    { id: 'frames', name: 'Frames', what: 'Pictures over time.', slot: [0, 4, 15, 2], panel: 'tracks', parts: parts('frames', 8) },
    { id: 'levels', name: 'Levels', slot: [15, 4, 5, 2], panel: 'faders' },
    { id: 'brushes', name: 'Brushes', slot: [0, 1, 4, 3], panel: 'list', parts: parts('brushes', 2) },
    { id: 'paper', name: 'Paper', what: 'Where you draw.', slot: [4, 1, 11, 3], panel: 'canvas', parts: parts('paper', 7) },
    { id: 'motor', name: 'Paint engine', slot: 'off', parts: parts('motor', 8) },
    { id: 'export', name: 'Export', parts: parts('export', 4) },
    { id: 'bar', name: 'Toolbar', slot: [0, 0, 20, 1], panel: 'toolbar', parts: parts('bar', 6) },
    { id: 'other', name: 'Everything else', fold: true, slot: [0, 6, 20, 1], parts: parts('other', 8) },
  ].map(change) }],
});
const win = normalizeHomeConfig(windowGroup());
const VIEWS = [[750, 380], [750, 418], [750, 498], [910, 598], [1100, 600], [1500, 760]];

test('window layout: each slotted area sits where the app window has it, at every size that fits', () => {
  assert.deepEqual(win.errors, []);
  for (const [W, H] of VIEWS) {
    const l = layoutLevel(win.config, 'app', W, H);
    assert.ok(l.window, `${W}x${H} draws the window`);
    sane(l, W, H);
    const r = Object.fromEntries(l.boxes.map(b => [b.id, b.rect]));
    const below = (a, b) => assert.ok(r[a].y >= r[b].y + r[b].h, `${a} below ${b}`);
    const rightOf = (a, b) => assert.ok(r[a].x >= r[b].x + r[b].w, `${a} right of ${b}`);
    below('frames', 'paper'); below('levels', 'helper'); below('paper', 'bar'); below('other', 'frames');
    rightOf('helper', 'paper'); rightOf('paper', 'brushes'); rightOf('levels', 'frames');
    assert.ok(r.paper.w > r.helper.w && r.helper.w > r.brushes.w, 'the canvas is the widest, as on screen');
    for (const id of ['tablet', 'motor', 'export']) {
      assert.ok(r[id].y > l.window.rule.y, `${id} is under the line`);
      assert.equal(l.boxes.find(b => b.id === id).form, 'strip', 'no slot, or "off": off screen, never lost');
    }
    const other = l.boxes.find(b => b.id === 'other');
    assert.equal(other.form, 'flat', 'a slot beats `fold`');
    assert.ok(!other.chip);
    for (const b of l.boxes) {
      assert.equal(b.minis.length + b.more, b.box.parts.length, `${b.id}: every part is drawn or counted`);
      if (b.more && !(b.compact && b.form === 'strip')) assert.ok(b.moreRect, `${b.id} has a place for "+N more"`);
      if (b.room) assert.ok(b.minis.every(m => m.rect.y + m.rect.h <= b.room.y), `${b.id}: the drawing starts under the parts`);
    }
  }
});

test('window layout: a small view, or slots that overlap, draw the plain grid', () => {
  const plain = normalizeHomeConfig(windowGroup(({ slot, panel, ...a }) => a)).config;
  const strip = l => l.boxes.map(({ box, minis, ...b }) => ({ ...b, minis: minis.map(m => [m.id, m.rect]) }));
  for (const [W, H] of [[690, 420], [640, 700]]) {
    const small = layoutLevel(win.config, 'app', W, H);
    assert.equal(small.window, undefined);
    assert.deepEqual(strip(small), strip(layoutLevel(plain, 'app', W, H)));
    sane(small, W, H);
  }
  const clash = normalizeHomeConfig(windowGroup(a => (a.id === 'levels' ? { ...a, slot: [14, 4, 6, 2] } : a)));
  assert.equal(clash.errors.length, 1);
  assert.match(clash.errors[0], /"slot" of "frames" and "levels" overlap/);
  assert.equal(layoutLevel(clash.config, 'app', 1100, 600).window, undefined);
});

test('window layout: arrow keys follow the window, and every box is reachable from every other', () => {
  const moves = [
    ['frames', 'right', 'levels'], ['frames', 'up', 'paper'], ['frames', 'left', null], ['frames', 'down', 'other'],
    ['paper', 'right', 'helper'], ['paper', 'left', 'brushes'], ['paper', 'down', 'frames'], ['paper', 'up', 'bar'],
    ['levels', 'up', 'helper'], ['levels', 'left', 'frames'], ['helper', 'down', 'levels'], ['bar', 'down', 'paper'],
    ['other', 'up', 'frames'], ['tablet', 'right', 'motor'], ['motor', 'right', 'export'], ['motor', 'up', 'other'],
  ];
  for (const [W, H] of VIEWS) {
    const { boxes } = layoutLevel(win.config, 'app', W, H);
    for (const [from, dir, to] of moves) assert.equal(stepBox(boxes, from, dir, []), to, `${from} ${dir} at ${W}x${H}`);
    for (const start of boxes) {
      const seen = new Set([start.id]);
      const queue = [start.id];
      while (queue.length) {
        const at = queue.pop();
        for (const dir of ['left', 'right', 'up', 'down']) {
          const next = stepBox(boxes, at, dir, []);
          if (next && !seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
      assert.equal(seen.size, boxes.length, `all boxes from ${start.id} at ${W}x${H}`);
    }
  }
});
