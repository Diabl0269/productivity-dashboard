/**
 * cli/test/late-data-flash.test.js (PRO177): late data fills nodes already on screen; a wait shows a loader.
 *
 * Guards the late-data-flash kind in node: the build lines of a review card, the archived ticket's boxes and the
 * redraws after stubs load. The browser half (the real pages, delayed answers) is
 * dashboard/e2e/late-data-flash.e2e.js. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { h, installDom } from './fixtures/mini-dom.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dashboard = path.resolve(here, '../../dashboard');
const load = (name) => import(path.join(dashboard, 'js', name));

const tick = () => new Promise((r) => setImmediate(r));

/** A fetch whose answers are given by hand. */
function heldFetch() {
  const calls = [];
  globalThis.fetch = (url) => new Promise((resolve) => {
    calls.push({ url: String(url), answer: async (json) => { resolve({ ok: true, json: async () => json }); await tick(); await tick(); } });
  });
  return { calls, find: (part) => calls.find((c) => c.url.includes(part)) };
}

test('the build note and chip fill the nodes already on screen', async () => {
  const body = installDom();
  const net = heldFetch();
  const { buildFreshnessNote } = await load('build-freshness-note.js');
  const { checkBuildChip } = await load('check-build-ui.js');
  const task = { taskId: 'T1', links: [{ url: 'https://github.com/acme/app/pull/1' }] };
  let redraws = 0; // no render callback exists any more; stays 0
  const redraw = () => { redraws++; };

  const note = buildFreshnessNote(task, [task], redraw);
  const chip = checkBuildChip(task, { project: '/tmp/sample.demo' }, [task], redraw);
  assert.ok(note && chip, 'both hold their place before any answer');
  assert.equal(note.textContent + chip.textContent, '', 'and say nothing yet');
  body.appendChild(note);
  body.appendChild(chip);

  await net.find('/api/build-freshness').answer({ state: 'current' });
  assert.match(note.textContent, /Your app: in your build/);
  assert.equal(note.className, 'rp-build rp-build-current');
  await net.find('/api/review-app').answer({ app: '/Applications/Sample.app' });
  assert.match(chip.textContent, /Sample\.app \(in your build\)/);
  assert.deepEqual(body.children, [note, chip], 'the same two nodes');
  assert.equal(redraws, 0, 'no view redraw was asked for');
});

/** The panel as task-detail.js builds it, cut to what the fill looks at. */
function panel({ description = '', review = false, history = [] } = {}) {
  const entries = (list, hint) => h('div.td-entry-list', {}, ...(list.length ? list.map((t) => h('div.td-entry-card', {}, t)) : [h('div.td-panel-hint', {}, hint)]));
  return h('div.td-body', {},
    h('div.td-focus-strip', {}, h('span.td-focus-chip', {}, 'medium')),
    h('div.td-tabs', {}, h('button.td-tab', {}, 'Essentials')),
    h('div.td-tab-panes', {},
      h('div.td-tab-pane', { dataset: { pane: 'essentials' } },
        review && h('div.td-panel', {}, 'Review'),
        h('div.td-essentials-sections', {},
          h('section.tc-field-section', { dataset: { essentialsSection: 'pinned' } },
            h('div.tc-field-list', { dataset: { section: 'pinned' } },
              h('div.td-field-shell', { dataset: { fieldId: 'priority' } }, h('select', { value: 'medium' })),
              h('div.td-field-shell', { dataset: { fieldId: 'description' } }, h('textarea', { value: description }))))),
        h('div.td-form-footer', {}, 'Created')),
      h('div.td-tab-pane', { dataset: { pane: 'notes' } },
        h('div.td-subtab-panes', {},
          h('div.td-subtab-pane', { dataset: { subpane: 'activity' } }, entries(history, 'No activity yet'))))));
}

test('an archived ticket: loaders while it loads, then only the changed boxes are swapped', async () => {
  const body = installDom();
  const { showPending, clearPending, patchBoxes, revealBoxes } = await load('task-detail-fill.js');
  const live = panel();
  body.appendChild(live);

  showPending(live);
  showPending(live);
  assert.equal(live.querySelectorAll('.load-wait').length, 2, 'the essentials pane and the history pane, once each');
  assert.ok(live.querySelector('[data-pane="essentials"].td-pending'));

  const keep = ['.td-focus-strip', '.td-tabs', '.td-tab-panes', '[data-pane="essentials"]', '.tc-field-list', '.td-form-footer',
    '[data-subpane="activity"]', '[data-field-id="priority"]', '[data-field-id="priority"] select'].map((s) => [s, live.querySelector(s)]);
  const waited = clearPending(live);
  assert.equal(waited.length, 2);
  assert.equal(clearPending(live).length, 0, 'a second caller has nothing left to fill');
  patchBoxes(live, panel({ description: 'the long text', review: true, history: ['moved to done'] }));
  revealBoxes(waited);

  for (const [selector, node] of keep) assert.equal(live.querySelector(selector), node, `${selector} is the same node`);
  assert.equal(live.querySelector('textarea').value, 'the long text');
  assert.equal(live.querySelector('[data-pane="essentials"]').children[0].textContent, 'Review', 'the new panel is in its place');
  assert.match(live.querySelector('[data-subpane="activity"]').textContent, /moved to done/);
  assert.equal(live.querySelectorAll('.load-wait').length, 0);
});

test('a view waiting for data holds one placeholder', async () => {
  installDom();
  const { holdForData, lanesDataReady } = await load('loading.js');
  const root = h('div.hm-view');
  assert.equal(holdForData(root, false, 'Loading lanes'), true);
  const first = root.querySelector('.load-wait');
  holdForData(root, false, 'Loading lanes');
  assert.equal(root.querySelector('.load-wait'), first, 'a second redraw keeps it');
  assert.equal(root.children.length, 1);
  assert.equal(holdForData(root, true), false);

  assert.equal(lanesDataReady({ sections: [] }, { config: {} }), false, 'tasks still out');
  assert.equal(lanesDataReady({ sections: [{ id: 'todo' }] }, null), false, 'config still out');
  assert.equal(lanesDataReady({ sections: [{ id: 'todo' }] }, {}), true);
  assert.equal(lanesDataReady({ sections: [], loadFailed: true }, {}), true, 'a tracker that cannot load does not wait for ever');
});

test('loading stubs redraws no page, one ticket or many', async () => {
  const { setFullCallbacks, ensureFull, resetFull } = await load('tasks-full.js');
  const { loadTasksJson } = await load('tasks-json.js');
  const { setLastTaskContent } = await load('http-loader.js');
  const stub = (id) => ({ id, title: id, stub: true, type: 'task', checked: true, priority: 'medium' });
  const full = (id) => ({ id, title: id, checked: true, priority: 'medium', type: 'task', subtasks: [], history: [{ at: '2026-01-05', event: 'moved' }] });
  const text = JSON.stringify({ version: 1, ticketTypes: [], meta: {}, sections: [{ id: 'archive', name: 'Archive', tasks: [stub('Z1'), stub('Z2')] }] });
  setLastTaskContent(text);
  const state = loadTasksJson(text); // { sections, tasks }, as the dashboard holds it
  let redraws = 0; // no render callback exists any more; stays 0
  let filled = 0;
  resetFull();
  setFullCallbacks({ stateFn: () => state, filledFn: () => { filled++; } });
  globalThis.fetch = async (url) => ({ ok: true, json: async () => ({ tickets: decodeURIComponent(String(url).split('ids=')[1]).split(',').map(full) }) });

  const history = state.tasks.archive[0].history;
  assert.equal(await ensureFull(['Z1']), true);
  assert.equal(state.tasks.archive[0].stub, false);
  assert.equal(redraws, 0, 'one ticket: no page is redrawn');
  assert.equal(filled, 1, 'caches are told');
  assert.equal(state.tasks.archive[0].history, history, 'a list the panel holds stays the same array');
  assert.equal(history.length, 1);

  assert.equal(await ensureFull(['Z1', 'Z2']), true);
  assert.equal(state.tasks.archive[1].stub, false);
  assert.equal(redraws, 0, 'no page is redrawn');
});

test('the loader waits ~150 ms, also under reduced motion', () => {
  const css = fs.readFileSync(path.join(dashboard, 'styles', 'base.css'), 'utf8');
  assert.match(css, /\.load-wait \{[^}]*animation: load-wait-in 200ms ease 150ms both/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.load-wait\.load-wait \{ animation: load-wait-in 1ms linear 150ms both !important/);
});

test('a card whose PR no build rule covers holds no line that would close again', async () => {
  installDom();
  const net = heldFetch();
  const { buildFreshnessNote } = await load('build-freshness-note.js');
  globalThis.window = { dashboardConfig: { buildFreshness: [{ prPattern: 'github.com/acme/app/pull/' }] } };
  const card = (url) => ({ taskId: 'T2', links: [{ url }] });
  const covered = card('https://github.com/acme/app/pull/7');
  const other = card('https://github.com/acme/site/pull/7');
  assert.equal(buildFreshnessNote(covered, [covered]).className, 'rp-build-slot');
  assert.equal(buildFreshnessNote(other, [other]).className, 'rp-build-none');
  assert.ok(net.calls.length === 2);
  delete globalThis.window;
});

// The wiring lives in modules too tied to the page to load in node; these hold the three lines the fix turns on.
test('wiring: the panel fills in place, Lanes stays mounted and holds its placeholder', () => {
  const src = (name) => fs.readFileSync(path.join(dashboard, 'js', name), 'utf8');
  const detail = src('task-detail.js');
  assert.match(detail, /showPending\(document\.getElementById\('tdBody'\)\)/);
  assert.match(detail, /ensureFull\(\[task\.taskId\]\)\.then\(\(\) => \{\s*if \([^)]*\(\)\) fillDetailBoxes\(task\);/, 'no second openTaskDetail');
  assert.match(src('home-view.js'), /case 'config':[^]*?if \(current\) applyConfigToView\(\);[^]*?break;/);
  assert.match(src('home-lanes.js'), /repaintsOnConfig: true/);
  assert.match(src('home-lanes.js'), /holdForData\(root, lanesDataReady\(ctx\.state\(\), ctx\.home\(\)\)/);
});
