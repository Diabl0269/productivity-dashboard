/**
 * Smoke tests for dashboard/js/routing.js (parse/build path helpers).
 * Runs in Node with a mocked window.location — no browser needed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

function mockWindow(pathname) {
  global.window = {
    location: { pathname },
    history: { replaceState() {}, pushState() {} },
    addEventListener() {},
  };
}

test('parseRoute: the bare address opens Home (the old Overview tab is gone, PRO172)', async () => {
  mockWindow('/dashboard/');
  const { parseRoute, buildPath } = await import('../../dashboard/js/routing.js');
  const route = parseRoute();
  assert.equal(route.tab, 'home');
  assert.equal(route.homeView, undefined); // Home fills the view it remembers
  assert.equal(buildPath(route), '/dashboard/home');
});

test('parseRoute: /dashboard/overview lands on Home > Overview, keeping the place, project and ticket (PRO172)', async () => {
  global.window = {
    location: { pathname: '/dashboard/overview', search: '?where=oven&hproject=bakery&ticket=T7' },
    history: { replaceState() {}, pushState() {} },
    addEventListener() {},
  };
  const { parseRoute, buildPath, buildSearchForRoute } = await import('../../dashboard/js/routing.js');
  const route = parseRoute();
  assert.equal(route.tab, 'home');
  assert.equal(route.homeView, 'overview');
  assert.equal(route.where, 'oven');
  assert.equal(route.homeProject, 'bakery');
  assert.equal(route.taskId, 'T7');
  assert.equal(buildPath(route), '/dashboard/home/overview');
  assert.equal(buildSearchForRoute(route), '?where=oven&hproject=bakery&ticket=T7');
});

test('parseRoute: tasks with task id', async () => {
  mockWindow('/dashboard/tasks/T7');
  const { parseRoute, buildPath } = await import('../../dashboard/js/routing.js');
  const route = parseRoute();
  assert.equal(route.tab, 'tasks');
  assert.equal(route.taskId, 'T7');
  assert.equal(buildPath(route), '/dashboard/tasks/T7');
});

test('parseRoute: tasks list view', async () => {
  mockWindow('/dashboard/tasks/list');
  const { parseRoute, buildPath } = await import('../../dashboard/js/routing.js');
  const route = parseRoute();
  assert.equal(route.tab, 'tasks');
  assert.equal(route.taskView, 'list');
  assert.equal(buildPath(route), '/dashboard/tasks/list');
});

test('parseRoute: plan and legacy runplan open Home Lanes with every project (PRO170)', async () => {
  const { parseRoute, buildPath } = await import('../../dashboard/js/routing.js');
  for (const path of ['/dashboard/plan', '/dashboard/runplan']) {
    mockWindow(path);
    global.window.location.search = '';
    const route = parseRoute();
    assert.equal(route.tab, 'home', path);
    assert.equal(route.homeView, 'lanes', path);
    assert.equal(route.allProjects, true, path);
    assert.equal(buildPath(route), '/dashboard/home/lanes', path);
  }
});

test('parseRoute: automations alias opens Home How it runs', async () => {
  mockWindow('/dashboard/automations');
  const { parseRoute, buildPath } = await import('../../dashboard/js/routing.js');
  const route = parseRoute();
  assert.equal(route.tab, 'home');
  assert.equal(route.homeView, 'how-it-runs');
  assert.equal(buildPath(route), '/dashboard/home/how-it-runs');
});

test('parseRoute: settings subtab', async () => {
  mockWindow('/dashboard/settings/ticket-types');
  const { parseRoute } = await import('../../dashboard/js/routing.js');
  const route = parseRoute();
  assert.equal(route.tab, 'settings');
  assert.equal(route.settingsSubtab, 'ticket-types');
});

test('registerRoutableTab: an external (iframe-mode) tab id becomes routable', async () => {
  mockWindow('/dashboard/ext-status-page-0');
  const { parseRoute, registerRoutableTab } = await import('../../dashboard/js/routing.js');

  // Before registration, an unknown tab id falls back to Home.
  assert.equal(parseRoute().tab, 'home');

  registerRoutableTab('ext-status-page-0');
  assert.equal(parseRoute().tab, 'ext-status-page-0');
});
