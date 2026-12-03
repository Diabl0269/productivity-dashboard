// Kind config-key-drift: a key the schema keeps but the dashboard serializer does not is erased by the next
// dashboard save (PRO80: history estimateAtStart). The field list is read from normalizeTask's own source,
// so a new field fails here until the sample below has it and the serializer keeps it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTask } from '../lib/schema.js';
import { loadTasksJson, serializeTasksJson } from '../../dashboard/js/tasks-json.js';

const at = '2026-01-01T00:00:00.000Z';
const sample = () => ({
  id: 'T1', title: 'Synthetic', description: 'd', color: '#112233', parentId: 'T2', type: 'task',
  dueDate: '2026-01-02', startDate: '2026-01-01', jiraKey: 'AB-1', issueUrl: 'https://example.com/i/1',
  project: 'p', lane: 'l', autoPriority: 'high', autoRank: 2, energy: 'deep', model: 'sonnet',
  custom: { team: 'x' }, snoozeUntil: '2026-01-03', blocked: true, waitingOn: 'someone',
  labels: ['a'], links: [{ url: 'https://example.com', label: 'l' }], blockedBy: ['T3'], assignee: 'me',
  estimateMinutes: 5, loggedMinutes: 4, recurrence: { freq: 'weekly', interval: 2 },
  timeEntries: [{ at, minutes: 3, note: 'n' }], decisions: [{ at, text: 't' }],
  notes: [{ at, text: 't', images: ['i.png'], edited: at }],
  history: [{ at, event: 'move', from: 'todo', to: 'in-progress', note: 'n', estimateAtStart: { median: 1, p75: 2, n: 6, group: 'g' } }],
});
const LEGACY = new Set(['note', 'modelEffort']); // migrated away by normalizeTask

test('the sample covers every field normalizeTask handles', () => {
  const fields = new Set([...normalizeTask.toString().matchAll(/\btask\.([A-Za-z]+)/g)].map(m => m[1]));
  assert.deepEqual([...fields].filter(f => !LEGACY.has(f) && !(f in sample())), []);
});

test('a dashboard load and save keeps every field of a ticket', () => {
  const want = normalizeTask(sample());
  const mem = loadTasksJson(JSON.stringify({ version: 1, sections: [{ id: 'todo', name: 'Todo', tasks: [sample()] }] }));
  const out = JSON.parse(serializeTasksJson(mem.sections, mem.tasks, mem.ticketTypes, mem.meta));
  const got = normalizeTask(out.sections[0].tasks[0]);
  for (const key of Object.keys(want)) assert.deepEqual(got[key], want[key], key);
});
