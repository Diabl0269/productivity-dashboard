/** AGE411: arrow keys prefer connected boxes; arrows are read out in words. Synthetic boxes only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepBox, nearestBox } from '../../dashboard/js/home-map-layout.js';
import { arrowWords } from '../../dashboard/js/home-map-cables.js';

const box = (id, x, y) => ({ id, rect: { x, y, w: 100, h: 60 } });
// a row: A, B (not connected to A), C (connected to A), and D below A
const boxes = [box('A', 0, 0), box('B', 150, 0), box('C', 300, 0), box('D', 0, 150)];

test('plain geometry would stop at B; connected-first skips to C', () => {
  assert.equal(nearestBox(boxes, 'A', 'right'), 'B');
  assert.equal(stepBox(boxes, 'A', 'right', ['C']), 'C');
});

test('a direction with no connected box falls back to the nearest box, so every box stays reachable', () => {
  assert.equal(stepBox(boxes, 'A', 'down', ['C']), 'D');
  assert.equal(stepBox(boxes, 'A', 'right', []), 'B');
  assert.equal(stepBox(boxes, 'A', 'left', ['C']), null);
});

test('arrowWords names both ends, the verb and the direction', () => {
  assert.equal(arrowWords('Your app', 'Online service', { forward: true, back: false, label: 'AI request' }), 'Your app to Online service: AI request');
  assert.equal(arrowWords('Your app', 'Online service', { forward: false, back: true, label: 'sign in' }), 'Online service to Your app: sign in');
  assert.equal(arrowWords('A', 'B', { forward: true, back: true, label: 'sync' }), 'A and B: sync, both ways');
  assert.equal(arrowWords('A', 'B', { forward: true, back: false }), 'A to B');
});
