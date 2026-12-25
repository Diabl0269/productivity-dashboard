/** cli/test/card-id.test.js (PRO242): every dashboard row gets its own ephemeral id. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTasksJson } from '../../dashboard/js/tasks-json.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('rows loaded in the same millisecond, with the same random number, still get different ids', (t) => {
  t.mock.method(Date, 'now', () => 1798233885535);
  t.mock.method(Math, 'random', () => 0.5);
  const tasks = ['A1', 'A2', 'A3'].map(id => ({ id, title: id }));
  const text = JSON.stringify({ version: 1, sections: [{ id: 'todo', name: 'To do', tasks }] });
  const ids = Object.values(loadTasksJson(text).tasks).flat().map(r => r.id);
  assert.equal(new Set(ids).size, 3);
});

test('no dashboard module builds an id from the clock plus a random number', () => {
  for (const dir of ['dashboard/js', 'shared']) {
    for (const f of readdirSync(path.join(root, dir), { recursive: true }).filter(f => f.endsWith('.js'))) {
      const src = readFileSync(path.join(root, dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      assert.doesNotMatch(src, /Date\.now\(\)\s*\+\s*Math\.random\(\)/, `${dir}/${f}: use nextCardId() from shared/card-id.js`);
    }
  }
});
