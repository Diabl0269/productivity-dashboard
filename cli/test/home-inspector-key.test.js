// AGE429, AGE483: the `\` key opens and closes the right panel on every page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectorShouldOpen, startsClosed, toggleIsSaved, followNote, FOLLOW_HOME_TABS } from '../../shared/home-inspector-state.js';
import { inspectorKeyToggles, keyTable, BUILTIN_KEYS, findKeyClashes } from '../../shared/home-keymap.js';

const base = { key: '\\', metaKey: false, ctrlKey: false, altKey: false, typing: false, dialogOpen: false };
const press = (over) => inspectorKeyToggles({ ...base, ...over });

test('\\ toggles the right panel on every page: no tab gate (AGE483)', () => {
  assert.equal(press({}), true);
  for (const tab of ['home', 'checks', 'tasks', 'metrics', 'memory', 'settings', 'projects']) {
    assert.equal(press({ tab }), true, `\\ on ${tab}`);
  }
});

test('\\ does nothing with a modifier, while typing, or with a dialog open', () => {
  assert.equal(press({ metaKey: true }), false);
  assert.equal(press({ ctrlKey: true }), false);
  assert.equal(press({ altKey: true }), false);
  assert.equal(press({ typing: true }), false, 'a note box keeps the character');
  assert.equal(press({ dialogOpen: true }), false);
  assert.equal(press({ key: 'n' }), false);
});

test('the key is in the key table once, with no clash, so the ? sheet and the docs list it', () => {
  assert.deepEqual(findKeyClashes(BUILTIN_KEYS), []);
  assert.deepEqual(findKeyClashes(keyTable()), []);
  const row = keyTable().find(r => r.id === 'inspector');
  assert.deepEqual(row?.keys, ['\\']);
});

test('the toggle tooltip shows the key, and the toggle is wired to the same function as the key', () => {
  const src = readFileSync(new URL('../../dashboard/js/home-inspector.js', import.meta.url), 'utf8');
  assert.match(src, /refs\.toggle\.title = `\$\{label\} \(\\\\\)`/, 'tooltip ends with (\\)');
  assert.match(src, /openBtn\.title = 'Show the inspector \(\\\\\)'/, 'the collapsed open button shows the key too');
  assert.match(src, /export function toggleInspector\(\)/);
  assert.match(src, /inspectorKeyToggles\(\{[\s\S]*?toggleInspector\(\);/, 'the key (installed with the panel, in the app shell) calls toggleInspector');
  const keys = readFileSync(new URL('../../dashboard/js/home-keys.js', import.meta.url), 'utf8');
  assert.doesNotMatch(keys, /toggleInspector|inspectorKeyToggles/, 'Home no longer owns the key (it would be Home-only)');
});

test('AGE483: the panel is built in the app shell once, beside every page, not inside Home', () => {
  const view = readFileSync(new URL('../../dashboard/js/home-view.js', import.meta.url), 'utf8');
  assert.match(view, /buildInspector\(mainHost/, 'mountSharedChrome builds it in #appMain');
  assert.doesNotMatch(view.slice(view.indexOf('function buildShell'), view.indexOf('function onChange')), /buildInspector/, 'buildShell no longer does');
  const html = readFileSync(new URL('../../dashboard/index.html', import.meta.url), 'utf8');
  const main = html.slice(html.indexOf('id="appMain"'), html.indexOf('<!-- /#appMain -->') > 0 ? html.indexOf('<!-- /#appMain -->') : undefined);
  for (const id of ['tasksPanel', 'checksPanel', 'metricsPanel', 'homePanel', 'projectsPanel', 'memoryPanel', 'settingsPanel']) {
    assert.ok(main.includes(`id="${id}"`), `${id} is inside #appMain, so the panel sits beside it`);
  }
});

test('AGE483: Checks starts closed on every arrival; a hand toggle there is not saved; Notes and How it works follow nothing', () => {
  assert.equal(startsClosed('checks'), true);
  assert.equal(startsClosed('tasks'), false);
  const on = (over) => inspectorShouldOpen({ narrow: false, saved: null, sheetOpen: false, ...over });
  assert.equal(on({ tab: 'tasks' }), true, 'open by default elsewhere');
  assert.equal(on({ tab: 'tasks', saved: 'closed' }), false, 'one saved choice for every other page');
  assert.equal(on({ tab: 'checks', saved: 'open' }), false, 'Checks starts shut whatever was saved');
  assert.equal(on({ tab: 'checks', saved: 'open', visit: true }), true, 'opened by hand during the stay');
  assert.equal(on({ tab: 'checks', visit: false }), false);
  assert.equal(toggleIsSaved('checks'), false);
  assert.equal(toggleIsSaved('home'), true);
  assert.deepEqual([...FOLLOW_HOME_TABS], ['work', 'talks', 'tickets']);
});

test('AGE483: a place-following tab says which place, or that none is selected', () => {
  assert.match(followNote('Mixer'), /Mixer/);
  assert.match(followNote(null), /No place is selected on Home/);
});
