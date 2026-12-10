/** dashboard/js/home-map-showwork.js (AGE410): the Show work choice defaults to off and is kept in storage. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readShowWork, writeShowWork, SHOW_WORK_KEY } from '../../dashboard/js/home-map-showwork.js';
import { shortLabel, statsWords } from '../../dashboard/js/home-map-draw.js';

const store = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) }; };

test('off by default, on after saving, off again', () => {
  const s = store();
  assert.equal(readShowWork(s), false);
  writeShowWork(true, s);
  assert.equal(s.getItem(SHOW_WORK_KEY), '1');
  assert.equal(readShowWork(s), true);
  writeShowWork(false, s);
  assert.equal(readShowWork(s), false);
});

test('a throwing or missing store never throws', () => {
  const bad = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } };
  assert.equal(readShowWork(bad), false);
  assert.doesNotThrow(() => writeShowWork(true, bad));
  assert.equal(readShowWork(null), false);
});

test('without work stats a box label is its name only; with them it says the counts', () => {
  const s = { openEpics: 3, ready: 1, review: 0, stale: 0, running: { working: 1, waitingCi: 0, waitingYou: 0 }, tickets: { open: 4, done: 2 } };
  assert.equal(shortLabel('Your app', null, 0, ''), 'Your app');
  assert.match(shortLabel('Your app', s, 0, ''), /3 open epics, 1 running, 1 ready/);
  assert.ok(statsWords(s).length > 0);
});
