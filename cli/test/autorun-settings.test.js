/** cli/test/autorun-settings.test.js: defaults, validation and merge of shared/autorun-settings.js. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, LABELS, validateSettings, normalizeSettings, mergeSettings, plainError, toPercent, toFraction } from '../../shared/autorun-settings.js';

test('normalizeSettings: missing or junk input gives the defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULTS);
  assert.deepEqual(normalizeSettings([1]), DEFAULTS);
  assert.deepEqual(normalizeSettings({ maxRuns: 'x', paceStop: 2, maxStarts: 0 }), DEFAULTS);
});

test('normalizeSettings: valid keys override, maxTotal null is kept', () => {
  const s = normalizeSettings({ maxRuns: 3, maxTotal: null, paceStop: 0.5, reviewCap: 0, extra: 1 });
  assert.equal(s.maxRuns, 3);
  assert.equal(s.maxTotal, null);
  assert.equal(s.paceStop, 0.5);
  assert.equal(s.reviewCap, 0);
  assert.equal(s.maxStarts, DEFAULTS.maxStarts);
  assert.equal('extra' in s, false);
});

test('validateSettings: accepts boundaries', () => {
  const r = validateSettings({ maxRuns: 1, maxTotal: null, paceStop: 1, reviewCap: 0, maxStarts: 1, finishedIdleMin: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.values.maxTotal, null);
  assert.deepEqual(validateSettings({}), { ok: true, values: {} });
});

test('validateSettings: rejects bad numbers', () => {
  for (const bad of [
    { maxRuns: 0 }, { maxRuns: 1.5 }, { maxRuns: '3' }, { maxRuns: null }, { maxRuns: NaN },
    { maxTotal: 0 }, { maxTotal: 2.2 }, { paceStop: -0.1 }, { paceStop: 1.01 },
    { reviewCap: -1 }, { reviewCap: 1.5 }, { maxStarts: 0 }, { finishedIdleMin: 0 }, { finishedIdleMin: Infinity },
  ]) {
    const r = validateSettings(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.error, /must|cannot/);
  }
  assert.equal(validateSettings(null).ok, false);
});

test('mergeSettings: keeps unknown keys and only overwrites given ones', () => {
  const merged = mergeSettings({ maxRuns: 4, note: 'keep', nested: { a: 1 } }, { maxTotal: 9 });
  assert.deepEqual(merged, { maxRuns: 4, note: 'keep', nested: { a: 1 }, maxTotal: 9 });
  assert.deepEqual(mergeSettings(null, { maxRuns: 2 }), { maxRuns: 2 });
});

test('plainError: the card words each problem with the setting\'s plain label and agrees with validateSettings (PRO172)', () => {
  assert.equal(plainError('maxRuns', 6), null);
  assert.equal(plainError('maxTotal', null), null, 'empty maxTotal means no limit');
  assert.equal(plainError('maxRuns', 0), 'Sessions autorun runs at once must be 1 or more.');
  assert.equal(plainError('maxRuns', 1.5), 'Sessions autorun runs at once must be a whole number.');
  assert.equal(plainError('maxRuns', null), 'Sessions autorun runs at once needs a number.');
  assert.match(plainError('maxTotal', NaN), /or leave it empty for no limit/);
  assert.equal(plainError('reviewCap', -1), 'Pause when this many items wait for your review must be 0 or more.');
  assert.match(plainError('paceStop', 1.2), /between 0 and 100 percent/);
  for (const key of Object.keys(LABELS)) {
    for (const v of [-5, 0, 0.5, 1, 1.5, 2, 100, null, NaN, '3']) {
      assert.equal(plainError(key, v) === null, validateSettings({ [key]: v }).ok, `${key} ${v}`);
    }
  }
  assert.equal(plainError('nope', 1), null);
});

test('toPercent and toFraction round-trip without float noise', () => {
  assert.equal(toPercent(0.85), 85);
  assert.equal(toPercent(0.855), 85.5);
  assert.equal(toFraction(85), 0.85);
  assert.equal(toFraction(82.5), 0.825);
  for (const p of [0, 1, 7, 33, 70, 85, 100]) assert.equal(toPercent(toFraction(p)), p);
});
