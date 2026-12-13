// AGE429: the `\` key opens and closes the Home inspector (the right panel) from Home only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectorKeyToggles, keyTable, BUILTIN_KEYS, findKeyClashes } from '../../shared/home-keymap.js';
import { homeViews } from '../../dashboard/js/home-state.js';

const base = { tab: 'home', key: '\\', metaKey: false, ctrlKey: false, altKey: false, typing: false, dialogOpen: false };
const press = (over) => inspectorKeyToggles({ ...base, ...over });

test('\\ toggles the inspector on Home', () => {
  assert.equal(press({}), true);
});

test('\\ does nothing off Home, with a modifier, while typing, or with a dialog open', () => {
  assert.equal(press({ tab: 'tasks' }), false);
  assert.equal(press({ metaKey: true }), false);
  assert.equal(press({ ctrlKey: true }), false);
  assert.equal(press({ altKey: true }), false);
  assert.equal(press({ typing: true }), false, 'a note box keeps the character');
  assert.equal(press({ dialogOpen: true }), false);
  assert.equal(press({ key: 'n' }), false);
});

test('the key is in the key table once, with no clash, so the ? sheet and the docs list it', () => {
  assert.deepEqual(findKeyClashes(BUILTIN_KEYS), []);
  assert.deepEqual(findKeyClashes(keyTable({ views: homeViews() })), []);
  const row = keyTable({ views: homeViews() }).find(r => r.id === 'inspector');
  assert.deepEqual(row?.keys, ['\\']);
});

test('the toggle tooltip shows the key, and the toggle is wired to the same function as the key', () => {
  const src = readFileSync(new URL('../../dashboard/js/home-inspector.js', import.meta.url), 'utf8');
  assert.match(src, /refs\.toggle\.title = `\$\{label\} \(\\\\\)`/, 'tooltip ends with (\\)');
  assert.match(src, /openBtn\.title = 'Show the inspector \(\\\\\)'/, 'the collapsed open button shows the key too');
  assert.match(src, /export function toggleInspector\(\)/);
  const keys = readFileSync(new URL('../../dashboard/js/home-keys.js', import.meta.url), 'utf8');
  assert.match(keys, /toggleInspector\(\);/, 'the key calls toggleInspector');
});
