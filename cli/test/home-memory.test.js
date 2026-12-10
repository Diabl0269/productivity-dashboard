/**
 * What Home remembers between visits (PRO141): shared/home-memory.js (pure) and its one writer,
 * dashboard/js/home-state.js.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHomeConfig } from '../../shared/home-config.js';
import { parseMemory, restoredRoute, readMemory, MEMORY_KEY, PROJECT_KEY } from '../../shared/home-memory.js';

const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
});

const memory = { view: 'map', places: { bakery: 'oven', cafe: 'till' }, views: {} };

test('parseMemory: unreadable or odd stored text is empty memory', () => {
  for (const raw of [null, '', '{', '[]', '7', '{"view":3,"places":{"a":5},"views":[]}']) {
    assert.deepEqual(parseMemory(raw), { view: null, places: {}, views: {} }, String(raw));
  }
  assert.deepEqual(readMemory(null), { view: null, places: {}, views: {} });
});

test('restoredRoute: a bare Home address gets the remembered view, project and place', () => {
  assert.deepEqual(restoredRoute({ tab: 'home' }, memory, 'bakery'),
    { tab: 'home', homeView: 'map', homeProject: 'bakery', where: 'oven' });
});

test('restoredRoute: the old Plan address (all projects) never takes a remembered place (PRO170)', () => {
  assert.deepEqual(restoredRoute({ tab: 'home', homeView: 'lanes', allProjects: true }, memory, 'bakery'),
    { tab: 'home', homeView: 'lanes', allProjects: true, homeProject: 'bakery' });
});

test('restoredRoute: an address with ?where= is used as it is', () => {
  const route = { tab: 'home', where: 'shelf' };
  assert.deepEqual(restoredRoute(route, memory, 'bakery'), route);
});

test('restoredRoute: the address view and project win, and the place follows the project', () => {
  assert.deepEqual(restoredRoute({ tab: 'home', homeView: 'lanes', homeProject: 'cafe' }, memory, 'bakery'),
    { tab: 'home', homeView: 'lanes', homeProject: 'cafe', where: 'till' });
  assert.equal(restoredRoute({ tab: 'home', homeProject: 'farm' }, memory, 'bakery').where, undefined);
});

const config = normalizeHomeConfig({ version: 1, groups: [{ id: 'shop', name: 'Shop', areas: [{ id: 'oven', name: 'Oven' }] }] }).config;

test('home-state: changes are stored, Esc included, and a new page load restores them', async () => {
  store.clear();
  const first = await import('../../dashboard/js/home-state.js?visit=1');
  for (const [id, key] of [['overview', 1], ['map', 2]]) first.registerHomeView({ id, label: id, key, render() {} });
  first.setProject('bakery');
  first.setHomeData({ project: 'bakery', config });
  first.setView('map');
  first.setSelection('oven');
  assert.equal(store.get(PROJECT_KEY), 'bakery');
  assert.equal(JSON.parse(store.get(MEMORY_KEY)).places.bakery, 'oven');
  first.setViewMemory('bakery', 'map', { scroll: 40 });

  const second = await import('../../dashboard/js/home-state.js?visit=2');
  for (const [id, key] of [['overview', 1], ['map', 2]]) second.registerHomeView({ id, label: id, key, render() {} });
  const route = second.restoreHomeRoute({ tab: 'home' });
  assert.deepEqual(route, { tab: 'home', homeView: 'map', homeProject: 'bakery', where: 'oven' });
  second.applyHomeRoute(route);
  assert.equal(second.getHomeView(), 'map');
  assert.equal(second.setHomeData({ project: 'bakery', config }), null);
  assert.equal(second.selectedBoxId(), 'oven');
  assert.deepEqual(second.getViewMemory('bakery', 'map'), { scroll: 40 });
  second.clearSelection();
  assert.equal(JSON.parse(store.get(MEMORY_KEY)).places.bakery, undefined);
});

test('home-state: a load on another tab seeds Home for the first visit, and a lost place says nothing', async () => {
  store.clear();
  store.set(PROJECT_KEY, 'bakery');
  store.set(MEMORY_KEY, JSON.stringify({ view: 'map', places: { bakery: 'gone' } }));
  const s = await import('../../dashboard/js/home-state.js?visit=3');
  s.registerHomeView({ id: 'map', label: 'map', key: 2, render() {} });
  assert.deepEqual(s.restoreHomeRoute({ tab: 'tasks' }), { tab: 'tasks' });
  assert.deepEqual(s.homeRouteState(), { homeView: 'map', automationId: undefined, automationDefaults: undefined, where: 'gone', homeProject: 'bakery' });
  assert.equal(s.setHomeData({ project: 'bakery', config }), null);
  assert.equal(s.selectedBoxId(), null);
});
