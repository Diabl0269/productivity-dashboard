import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTasksJson, serializeTasksJson } from '../../dashboard/js/tasks-json.js';

test('a dashboard load and save keeps the start estimate on a history entry', () => {
  const estimateAtStart = { median: 3.5, p75: 4.75, n: 6, group: 'model:sonnet' };
  const history = [{ at: '2026-01-01T00:00:00.000Z', event: 'move', from: 'todo', to: 'in-progress', estimateAtStart }];
  const text = JSON.stringify({ version: 1, sections: [{ id: 'todo', name: 'Todo', tasks: [{ id: 'T1', title: 'Synthetic', history }] }] });
  const a = loadTasksJson(text);
  const saved = serializeTasksJson(a.sections, a.tasks, a.ticketTypes, a.meta);
  assert.deepEqual(JSON.parse(saved).sections[0].tasks[0].history[0].estimateAtStart, estimateAtStart);
});
