/**
 * AGE454: dashboard/js/layout.js, the pure side of the two page layouts (sidebar / top bar).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYOUT_KEY, DEFAULT_LAYOUT, NAV_ENTRIES, SIDE_GROUPS, TOP_BAR_IDS, MORE_IDS, TOP_BAR_MERGED, normalizeLayout, otherLayout,
  readLayout, writeLayout, effectiveLayout, toggleLabel, navEntry, entryActive, isLayoutKey, nextSelection,
  numberedIds, moreNumber, pageForNumber, numberForPage, pageNumberFromEvent, MAX_PAGE_NUMBER,
} from '../../dashboard/js/layout.js';

const memory = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test('the sidebar is the default and anything unknown normalises to it', () => {
  assert.equal(DEFAULT_LAYOUT, 'side');
  for (const v of [undefined, null, '', 'Side', 'left', 3]) assert.equal(normalizeLayout(v), 'side');
  assert.equal(normalizeLayout('top'), 'top');
  assert.equal(otherLayout('side'), 'top');
  assert.equal(otherLayout('top'), 'side');
  assert.equal(otherLayout('nonsense'), 'top');
});

test('the saved choice round-trips and storage failures never throw', () => {
  const s = memory();
  assert.equal(readLayout(s), 'side');
  assert.equal(writeLayout(s, 'top'), true);
  assert.equal(s.getItem(LAYOUT_KEY), 'top');
  assert.equal(readLayout(s), 'top');
  writeLayout(s, 'garbage');
  assert.equal(readLayout(s), 'side');
  const broken = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } };
  assert.equal(readLayout(broken), 'side');
  assert.equal(writeLayout(broken, 'top'), false);
  assert.equal(readLayout(undefined), 'side');
  assert.equal(writeLayout(null, 'top'), false);
});

test('a narrow window always draws the top bar', () => {
  assert.equal(effectiveLayout('side', false), 'side');
  assert.equal(effectiveLayout('side', true), 'top');
  assert.equal(effectiveLayout('top', false), 'top');
  assert.equal(effectiveLayout('bogus', false), 'side');
});

test('the toggle label names the layout and what a click gives', () => {
  assert.equal(toggleLabel('side'), 'Layout: sidebar (click for top bar)');
  assert.equal(toggleLabel('top'), 'Layout: top bar (click for sidebar)');
});

test('every entry appears once in the sidebar, and once in the top bar, its More menu or the page it is merged into', () => {
  const all = NAV_ENTRIES.map(e => e.id).sort();
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(SIDE_GROUPS.flatMap(g => g.ids).sort(), all);
  assert.deepEqual([...TOP_BAR_IDS, ...MORE_IDS, ...Object.keys(TOP_BAR_MERGED)].sort(), all);
  assert.deepEqual(SIDE_GROUPS.map(g => g.label), ['Now', 'Work', 'System']);
  assert.deepEqual(TOP_BAR_IDS, ['home', 'checks', 'lanes', 'tickets', 'map', 'how-it-runs', 'metrics']);
  assert.deepEqual(MORE_IDS, ['projects', 'memory', 'settings']);
  assert.equal(new Set(NAV_ENTRIES.map(e => e.btnId)).size, NAV_ENTRIES.length);
});

test('an entry is a main tab or a Home view, and the view ids are ones Home registers', () => {
  const MAIN = ['home', 'tasks', 'projects', 'memory', 'settings', 'metrics', 'checks'];
  const VIEWS = ['overview', 'map', 'lanes', 'tickets', 'how-it-runs'];
  for (const e of NAV_ENTRIES) {
    assert.ok(MAIN.includes(e.tab), `${e.id} tab`);
    if (e.view) { assert.equal(e.tab, 'home'); assert.ok(VIEWS.includes(e.view), `${e.id} view`); }
  }
  assert.deepEqual(NAV_ENTRIES.filter(e => e.tab === 'home').map(e => e.view).sort(), [...VIEWS].sort());
});

test('exactly one entry is active for any page', () => {
  const pages = [
    ...['tasks', 'projects', 'memory', 'settings', 'metrics', 'checks'].map(tab => ({ tab, view: 'overview' })),
    ...['overview', 'map', 'lanes', 'tickets', 'how-it-runs'].map(view => ({ tab: 'home', view })),
  ];
  for (const here of pages) {
    for (const layout of ['side', 'top']) {
      const on = NAV_ENTRIES.filter(e => entryActive(e, here, layout));
      assert.equal(on.length, 1, `${layout} ${here.tab}/${here.view}: ${on.map(e => e.id)}`);
    }
  }
  const tasks = { tab: 'tasks', view: 'overview' };
  assert.deepEqual(NAV_ENTRIES.filter(e => entryActive(e, tasks, 'top')).map(e => e.id), ['tickets'], 'AGE473: Tasks is part of Tickets in the top bar');
  assert.deepEqual(NAV_ENTRIES.filter(e => entryActive(e, tasks, 'side')).map(e => e.id), ['tasks']);
  assert.equal(entryActive(navEntry('home'), { tab: 'home', view: 'overview' }), true);
  assert.equal(entryActive(navEntry('home'), { tab: 'home', view: 'lanes' }), false);
  assert.equal(entryActive(navEntry('lanes'), { tab: 'tasks', view: 'lanes' }), false, 'a stale Home view is not active off Home');
  assert.equal(navEntry('nope'), null);
});

test('only plain Shift+L toggles the layout', () => {
  assert.equal(isLayoutKey({ key: 'L', shiftKey: true }), true);
  assert.equal(isLayoutKey({ key: 'l', shiftKey: false }), false);
  assert.equal(isLayoutKey({ key: 'L', shiftKey: true, metaKey: true }), false);
  assert.equal(isLayoutKey({ key: 'L', shiftKey: true, ctrlKey: true }), false);
  assert.equal(isLayoutKey({ key: 'L', shiftKey: true, altKey: true }), false);
});

test('Checks selection: keep it, else the next ticket, else the previous, else the first', () => {
  const before = ['a', 'b', 'c', 'd'];
  assert.equal(nextSelection(before, before, 'b'), 'b');
  assert.equal(nextSelection(before, ['a', 'c', 'd'], 'b'), 'c');
  assert.equal(nextSelection(before, ['a', 'b'], 'c'), 'b');
  assert.equal(nextSelection(before, ['a', 'b', 'c'], 'd'), 'c');
  assert.equal(nextSelection(before, ['x', 'y'], 'b'), 'x');
  assert.equal(nextSelection([], ['x', 'y'], null), 'x');
  assert.equal(nextSelection(before, ['a'], 'zzz'), 'a');
  assert.equal(nextSelection(before, [], 'b'), null);
});

test('PRO187: one Automations entry in every look, no second one in More, and no Automations tab', () => {
  const named = NAV_ENTRIES.filter(e => e.label === 'Automations');
  assert.equal(named.length, 1);
  assert.deepEqual({ tab: named[0].tab, view: named[0].view }, { tab: 'home', view: 'how-it-runs' });
  const id = named[0].id;
  assert.equal(SIDE_GROUPS.flatMap(g => g.ids).filter(x => x === id).length, 1);
  assert.deepEqual(SIDE_GROUPS.find(g => g.label === 'System').ids, [id, 'metrics', 'memory', 'settings']);
  assert.equal(TOP_BAR_IDS.filter(x => x === id).length, 1);
  assert.equal(TOP_BAR_IDS.indexOf(id), 5, 'keeps its place in the top bar');
  assert.ok(!MORE_IDS.includes(id));
  assert.ok(!NAV_ENTRIES.some(e => e.tab === 'automations' || e.btnId === 'automationsTabBtn'));
  assert.ok(!NAV_ENTRIES.some(e => e.label === 'How it runs'));
});

test('AGE488: in the sidebar Cmd+1..9 are the first nine entries top to bottom, Home first', () => {
  const drawn = SIDE_GROUPS.flatMap(g => g.ids);
  assert.deepEqual(numberedIds('side'), drawn.slice(0, MAX_PAGE_NUMBER));
  for (let n = 1; n <= MAX_PAGE_NUMBER; n++) assert.deepEqual(pageForNumber('side', n), { id: drawn[n - 1] }, `Cmd+${n}`);
  assert.deepEqual(pageForNumber('side', 1), { id: 'home' });
  assert.deepEqual(pageForNumber('side', 2), { id: 'checks' });
  assert.deepEqual(pageForNumber('side', 3), { id: 'lanes' });
  assert.deepEqual(pageForNumber('side', 7), { id: 'map' });
  assert.deepEqual(pageForNumber('side', 8), { id: 'how-it-runs' });
  assert.equal(moreNumber('side'), null);
  // the pages past 9 have no number (the palette reaches them)
  assert.equal(numberForPage('side', 'settings'), null);
  assert.equal(numberForPage('side', 'memory'), null);
});

test('AGE488: in the top bar Cmd+1..7 are the bar left to right and Cmd+8 is More', () => {
  assert.deepEqual(numberedIds('top'), [...TOP_BAR_IDS]);
  TOP_BAR_IDS.forEach((id, i) => assert.deepEqual(pageForNumber('top', i + 1), { id }));
  assert.equal(moreNumber('top'), TOP_BAR_IDS.length + 1);
  assert.equal(moreNumber('top'), 8);
  assert.deepEqual(pageForNumber('top', 8), { more: true });
  assert.equal(pageForNumber('top', 9), null);
  // pages in the More menu have no number of their own
  for (const id of MORE_IDS) assert.equal(numberForPage('top', id), null, id);
});

test('AGE488: every number follows the drawn order, one page per number, in each look', () => {
  for (const look of ['side', 'top']) {
    const seen = new Set();
    for (let n = 1; n <= MAX_PAGE_NUMBER; n++) {
      const hit = pageForNumber(look, n);
      if (!hit || hit.more) continue;
      assert.ok(navEntry(hit.id), `${look} Cmd+${n} names a real entry`);
      assert.ok(!seen.has(hit.id), `${look}: ${hit.id} has one number`);
      seen.add(hit.id);
      assert.equal(numberForPage(look, hit.id), n, 'the badge and the key agree');
    }
  }
  assert.equal(pageForNumber('side', 0), null);
  assert.equal(pageForNumber('side', 10), null);
  assert.equal(pageForNumber('side', 1.5), null);
});

test('AGE488: only Cmd or Ctrl with a digit 1-9 and nothing else is a page key', () => {
  assert.equal(pageNumberFromEvent({ key: '3', metaKey: true }), 3);
  assert.equal(pageNumberFromEvent({ key: '9', ctrlKey: true }), 9);
  assert.equal(pageNumberFromEvent({ key: '3' }), null, 'a bare 3 changes nothing');
  assert.equal(pageNumberFromEvent({ key: '3', shiftKey: true }), null);
  assert.equal(pageNumberFromEvent({ key: '3', metaKey: true, altKey: true }), null);
  assert.equal(pageNumberFromEvent({ key: '3', metaKey: true, shiftKey: true }), null);
  assert.equal(pageNumberFromEvent({ key: '0', metaKey: true }), null);
  assert.equal(pageNumberFromEvent({ key: 'a', metaKey: true }), null);
});

test('AGE488: one keymap for pages (action-drift guard): the keys and badges come from layout.js, no second order or bare-digit branch', async () => {
  const { readFileSync } = await import('node:fs');
  const src = (f) => readFileSync(new URL(`../../dashboard/js/${f}`, import.meta.url), 'utf8');
  assert.ok(!/MAIN_TAB_ORDER|MAIN_TAB_BTN_IDS/.test(src('state.js')), 'state.js has no second page order');
  assert.ok(!/\[1-9\]|parseInt\(e\.key/.test(src('state.js') + src('home-keys.js')), 'no digit-key branch outside nav-layout.js');
  const nav = src('nav-layout.js');
  assert.match(nav, /pageForNumber\(currentLayout\(\)/, 'the key reads the drawn order');
  assert.match(nav, /numberForPage\(layout, entry\.id\)/, 'the badge reads the same order');
  assert.match(nav, /window\.addEventListener\(LAYOUT_EVENT, renderNav\)/, 'badges are redrawn with the nav when the look changes');
  assert.match(nav, /paintBadges\(\);\n\s+sync\(\)/, 'renderNav repaints the badges');
});
