/**
 * shared/home-map-links.js (AGE407, AGE409): which boxes talk to which, per level, and the arrow geometry that draws them.
 * Synthetic maps only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHomeConfig } from '../../shared/home-config.js';
import { levelLinks, linksOf, visibleAt, linkLine } from '../../shared/home-map-links.js';
import { routeBetween, crosses } from '../../dashboard/js/home-map-cables.js';

const { config, errors } = normalizeHomeConfig({
  version: 1,
  groups: [
    { id: 'app', name: 'Your app', areas: [
      { id: 'chat', name: 'AI assistant', parts: [{ id: 'chat-client', name: 'AI client' }] },
      { id: 'canvas', name: 'Synth canvas' },
    ] },
    { id: 'cloud', name: 'Online service', areas: [
      { id: 'api', name: 'API', parts: [{ id: 'api-server', name: 'API server' }] },
      { id: 'models', name: 'AI models' },
    ] },
    { id: 'ship', name: 'Releases', areas: [{ id: 'deploy', name: 'Deploys' }] },
  ],
  cables: [
    { from: 'chat', to: 'api', label: 'AI request', summary: 'asks for AI' },
    { from: 'chat-client', to: 'models', label: 'hosted API' },
    { from: 'api', to: 'models', label: 'model call' },
    { from: 'canvas', to: 'chat', label: 'edits from' },
    { from: 'deploy', to: 'api-server', label: 'deploys' },
  ],
});

test('the fixture is a clean config', () => assert.deepEqual(errors, []));

test('visibleAt names the box of a depth that holds a place, only under the zoomed box', () => {
  assert.equal(visibleAt(config, 0, null, 'chat-client'), 'app');
  assert.equal(visibleAt(config, 1, 'app', 'chat-client'), 'chat');
  assert.equal(visibleAt(config, 1, 'app', 'api'), null, 'not under the zoomed group');
  assert.equal(visibleAt(config, 2, 'chat', 'chat'), null, 'a box has no part-depth name');
  assert.equal(visibleAt(config, 0, null, 'nope'), null);
});

test('top level: one link per pair of groups, both directions merged, same-group cables left out', () => {
  const links = levelLinks(config, 'system', null, ['app', 'cloud', 'ship']);
  assert.deepEqual(links.map(l => `${l.a}|${l.b}`).sort(), ['app|cloud', 'cloud|ship']);
  const appCloud = links.find(l => l.a === 'app');
  assert.equal(appCloud.forward, true, 'app -> cloud');
  assert.equal(appCloud.back, false);
  assert.equal(appCloud.label, 'asks for AI', 'a summary beats the cables\' own words');
  assert.equal(appCloud.labels.length, 2, 'every cable stays listed for the tooltip');
  const deploy = links.find(l => l.b === 'ship');
  assert.equal(deploy.label, 'deploys');
  assert.equal(deploy.back, true, 'ship -> cloud runs against the sorted order');
});

test('inside a group, cables between its areas are drawn with their own verbs; a link with many words is cut at two', () => {
  const app = levelLinks(config, 'group', 'app', ['chat', 'canvas']);
  assert.deepEqual(app.map(l => [l.a, l.b, l.label]), [['canvas', 'chat', 'edits from']]);
  const cloud = levelLinks(config, 'group', 'cloud', ['api', 'models']);
  assert.equal(cloud.length, 1);
  assert.equal(cloud[0].label, 'model call');
  const many = levelLinks({ ...config, cables: ['a', 'b', 'c'].map(x => ({ from: 'chat', to: 'api', label: x })) }, 'system', null, ['app', 'cloud']);
  assert.equal(many[0].label, 'a · b +1');
});

test('a link needs both ends drawn at the level', () => {
  assert.deepEqual(levelLinks(config, 'system', null, ['app']), []);
  assert.deepEqual(levelLinks(null, 'system', null, ['app']), []);
});

test('linksOf: what a box (and everything in it) talks to, named at its own depth', () => {
  const app = linksOf(config, 'app');
  assert.deepEqual(app.map(r => r.name), ['Online service']);
  assert.equal(app[0].out, true);
  assert.equal(app[0].in, false);
  assert.deepEqual(app[0].lines, ['AI assistant → API: AI request', 'AI client → AI models: hosted API']);
  const api = linksOf(config, 'api');
  assert.deepEqual(api.map(r => [r.name, r.out, r.in]).sort(), [['AI assistant', false, true], ['AI models', true, false], ['Deploys', false, true]]);
  assert.deepEqual(linksOf(config, 'ship').map(r => r.name), ['Online service']);
  assert.deepEqual(linksOf(config, 'canvas').map(r => r.name), ['AI assistant']);
  assert.deepEqual(linksOf(config, 'nope'), []);
  assert.equal(linkLine(config, config.cables[0]), 'AI assistant → API: AI request');
});

test('routeBetween: cut at both edges, whatever the direction; null when the boxes touch or overlap', () => {
  const a = { x: 0, y: 0, w: 100, h: 100 };
  const right = { x: 200, y: 0, w: 100, h: 100 };
  assert.deepEqual(routeBetween(a, right), { x1: 100, y1: 50, x2: 200, y2: 50 });
  assert.deepEqual(routeBetween(right, a), { x1: 200, y1: 50, x2: 100, y2: 50 });
  const below = { x: 0, y: 180, w: 100, h: 100 };
  assert.deepEqual(routeBetween(a, below), { x1: 50, y1: 100, x2: 50, y2: 180 });
  const diag = routeBetween(a, { x: 220, y: 220, w: 100, h: 100 });
  assert.ok(diag.x1 >= 50 && diag.x1 <= 100 && diag.y1 >= 50 && diag.y1 <= 100, 'leaves A on its edge');
  assert.ok(diag.x2 >= 220 && diag.x2 <= 270, 'enters B on its edge');
  assert.equal(routeBetween(a, { x: 105, y: 0, w: 100, h: 100 }), null, '5px apart: no room for an arrow');
  assert.equal(routeBetween(a, { x: 50, y: 50, w: 100, h: 100 }), null, 'overlapping');
  assert.equal(routeBetween(a, a), null);
});

test('crosses: a line through a third box is behind it; one along its edge or past it is not', () => {
  const box = { x: 100, y: 0, w: 100, h: 100 };
  assert.equal(crosses({ x1: 0, y1: 50, x2: 300, y2: 50 }, box), true);
  assert.equal(crosses({ x1: 0, y1: 150, x2: 300, y2: 150 }, box), false, 'below it');
  assert.equal(crosses({ x1: 0, y1: 100, x2: 300, y2: 100 }, box), false, 'along its bottom edge');
  assert.equal(crosses({ x1: 0, y1: 50, x2: 90, y2: 50 }, box), false, 'stops short');
  assert.equal(crosses({ x1: 150, y1: -50, x2: 150, y2: 150 }, box), true, 'straight down through it');
});
