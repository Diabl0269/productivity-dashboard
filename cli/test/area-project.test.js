/**
 * cli/test/area-project.test.js — PRO163: File review files an app-lane note saved under the umbrella
 * project as a child-project ticket; workspace lanes and unknown lanes keep the umbrella (synthetic data).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { laneProjectMap, projectForArea } from '../../shared/area-project.js';
import { planFiling, applyFiling } from '../../shared/review-filing.js';
import { nextTaskId } from '../../shared/task-ids.js';

const AT = '2026-12-10T10:00:00.000Z';
const config = {
  groups: [
    { id: 'app', keywordProjects: ['frontend'], areas: [
      { id: 'mixer', lanes: ['mixer'] },
      { id: 'other', projects: ['frontend'], lanes: ['recording'], parts: [{ id: 'p', lanes: ['modulation'] }] },
    ] },
    { id: 'backend', keywordProjects: ['backend'], areas: [{ id: 'billing', lanes: ['billing'] }] },
    { id: 'ops', keywordProjects: ['marketing'], areas: [{ id: 'workspace', projects: ['umbrella', 'tracker'], lanes: ['workflow'] }] },
  ],
};
const projects = [
  { id: 'umbrella', prefix: 'UMB' },
  { id: 'frontend', prefix: 'FRO', parentId: 'umbrella' },
  { id: 'backend', prefix: 'BAC', parentId: 'umbrella' },
  { id: 'marketing', prefix: 'MAR', parentId: 'umbrella' },
  { id: 'other', prefix: 'OTH' },
];

test('laneProjectMap: part -> area -> group, first place wins', () => {
  assert.deepEqual(laneProjectMap(config), {
    mixer: 'frontend', recording: 'frontend', modulation: 'frontend', billing: 'backend', workflow: 'umbrella',
  });
});

test('projectForArea maps only umbrella -> descendant', () => {
  const m = laneProjectMap(config);
  assert.equal(projectForArea('umbrella', 'mixer', m, projects), 'frontend');
  assert.equal(projectForArea('umbrella', 'billing', m, projects), 'backend');
  assert.equal(projectForArea('umbrella', 'workflow', m, projects), 'umbrella');
  assert.equal(projectForArea('umbrella', 'unknown-lane', m, projects), 'umbrella');
  assert.equal(projectForArea('other', 'mixer', m, projects), 'other', 'not an ancestor: unchanged');
  assert.equal(projectForArea('frontend', 'mixer', m, projects), 'frontend');
  assert.equal(projectForArea(null, 'mixer', m, projects), null);
});

function docWithFreeNotes() {
  const ids = ['inbox', 'backlog', 'todo', 'in-progress', 'review', 'done', 'archive'];
  return {
    version: 1,
    meta: {
      projects,
      freeNotes: [
        { n: 1, at: AT, text: 'mixer meters jitter', kind: 'fix', state: 'new', project: 'umbrella', area: 'mixer' },
        { n: 2, at: AT, text: 'tracker search is slow', kind: 'fix', state: 'new', project: 'umbrella', area: 'workflow' },
      ],
    },
    sections: ids.map(id => ({ id, name: id, tasks: [] })),
  };
}

test('filing: mixer note gets a Frontend epic and ticket, workflow note stays under the umbrella', () => {
  const doc = docWithFreeNotes();
  const plan = planFiling(doc, { laneProjects: laneProjectMap(config) });
  const byArea = Object.fromEntries(plan.groups.map(g => [g.area, g]));
  assert.equal(byArea.mixer.epic.project, 'frontend');
  assert.equal(byArea.workflow.epic.project, 'umbrella');
  const res = applyFiling(doc, plan, { newId: (p) => nextTaskId(doc.sections.flatMap(x => x.tasks), p || null, projects) });
  assert.equal(res.filed.length, 2);
  const all = doc.sections.flatMap(s => s.tasks);
  const ids = Object.fromEntries(all.map(t => [t.title, t]));
  assert.match(ids['Mixer meters jitter'].id, /^FRO\d+$/);
  assert.equal(ids['Mixer meters jitter'].project, 'frontend');
  assert.match(ids['Mixer follow-ups'].id, /^FRO\d+$/);
  assert.match(ids['Tracker search is slow'].id, /^UMB\d+$/);
});

test('filing without a map keeps the umbrella project', () => {
  const doc = docWithFreeNotes();
  const plan = planFiling(doc, { laneProjects: null });
  assert.ok(plan.groups.every(g => g.epic.project === 'umbrella'));
});
