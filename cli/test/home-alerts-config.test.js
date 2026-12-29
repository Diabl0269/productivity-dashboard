/** `alerts` in home.config.json (MAR137): defaults, every bad input a plain-words line, nothing throws. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeHomeConfig } from '../../shared/home-config.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const norm = alerts => normalizeHomeConfig({ version: 1, groups: [], alerts });
const ok = { id: 'replies', type: 'reply-file', path: '~/x/replies.json' };

test('a minimal source, and no alerts key at all', () => {
  assert.deepEqual(norm([ok]).errors, []);
  assert.deepEqual(norm([ok]).config.alerts, [{ ...ok, maxAgeMin: null, draft: null }]);
  assert.deepEqual(normalizeHomeConfig({ version: 1, groups: [] }).config.alerts, []);
  assert.deepEqual(normalizeHomeConfig({ groups: {}, areas: [] }).config.alerts, []);
});

test('every option is read; a draft without a label gets the default one', () => {
  const { config, errors } = norm([{ ...ok, path: 'data/r.json', maxAgeMin: 60, draft: { prompt: ' Answer. ' } }, { ...ok, id: 'abs', path: '/x/r.json', draft: { label: 'Reply', prompt: 'p' } }]);
  assert.deepEqual(errors, []);
  assert.deepEqual(config.alerts.map(a => [a.path, a.maxAgeMin, a.draft]), [
    ['data/r.json', 60, { label: 'Draft with Claude', prompt: 'Answer.' }],
    ['/x/r.json', null, { label: 'Reply', prompt: 'p' }],
  ]);
});

test('bad entries and duplicates are skipped with a reason', () => {
  const { config, errors } = norm(['text', { type: 'reply-file' }, ok, ok, { ...ok, id: 't', type: 'other' }, { ...ok, id: 'u', type: '__proto__' },
    { ...ok, id: 'p', path: 'r.txt' }, { ...ok, id: 'q', path: '~someone/r.json' }, { ...ok, id: 'n', path: undefined }]);
  assert.deepEqual(config.alerts.map(a => a.id), ['replies']);
  assert.equal(errors.length, 8);
  assert.equal(norm('nope').errors.length, 1);
});

test('bad options fall back and unknown keys are reported', () => {
  const { config, errors } = norm([{ ...ok, maxAgeMin: -1, extra: true, draft: { label: 'x', other: 1 } }]);
  assert.deepEqual([config.alerts[0].maxAgeMin, config.alerts[0].draft], [null, null]);
  for (const word of ['extra', 'maxAgeMin', 'other', 'prompt']) assert.ok(errors.some(e => e.includes(word)), word);
});

test('the example config has a clean alerts entry', () => {
  const { config, errors } = normalizeHomeConfig(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'home.config.example.json'), 'utf8')));
  assert.deepEqual(errors, []);
  assert.equal(config.alerts[0].id, 'replies');
});

test('BAC334: a sync-check source needs a .py script, a one-line command and a label', () => {
  const sync = { id: 'hooks', type: 'sync-check', script: '../../scripts/install.py', command: ' python3 scripts/install.py ', label: 'Hooks' };
  const good = norm([sync]);
  assert.deepEqual(good.errors, []);
  assert.deepEqual(good.config.alerts, [{ ...sync, command: 'python3 scripts/install.py' }]);
  const bad = norm([
    { ...sync, id: 'a', script: 'run.sh' }, { ...sync, id: 'b', command: 'python3 x.py\nrm -rf y' },
    { ...sync, id: 'c', label: '  ' }, { ...sync, id: 'd', command: undefined }, { ...sync, id: 'e', script: '~someone/x.py' },
  ]);
  assert.deepEqual(bad.config.alerts, []);
  assert.equal(bad.errors.length, 5);
});

test('waitsOn keeps ticket ids and names the bad ones', () => {
  const { config, errors } = norm([{ ...ok, waitsOn: { youtube: 'MAR153', tiktok: 'soon' } }]);
  assert.deepEqual(config.alerts[0].waitsOn, { youtube: 'MAR153' });
  assert.match(errors.join(' '), /waitsOn.*tiktok/);
  assert.match(norm([{ ...ok, waitsOn: ['MAR1'] }]).errors.join(' '), /waitsOn/);
});
