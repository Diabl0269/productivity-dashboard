#!/usr/bin/env node
// Synthetic CH_HOME for the pick-card e2e (AGE329): node dashboard/e2e/pick-card-fixture.js <dir>
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: pick-card-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });
const BOARD = 'https://claude.ai/artifact/ABC123';
const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
const check = text => ({ text, checked: false, addedAt: '2026-11-01T10:00:00Z', noProject: 'synthetic fixture, nothing to open' });
const base = (id, extra) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', subtasks: [], description: PLAIN, created: '2026-10-15', updated: '2026-11-05', type: 'epic', project: 'bakery', ...extra });
const doc = {
  version: 1,
  meta: { dailyPlan: { date: '2026-11-06', taskIds: [], carriedIds: [] } },
  sections: [
    { id: 'review', name: 'Ready for review', tasks: [
      base('PICK-EPIC', { result: { at: '2026-11-01T10:00:00Z', shipped: ['a board'], ci: 'all passed' }, checks: [
        check(`At ${BOARD}, is look A, B or C the calmest? Comment your pick`),
        check(`In the app, is the dot calm? Board: ${BOARD}`),
      ] }),
    ] },
    { id: 'in-progress', name: 'In progress', tasks: [base('PICK-ASK', { type: 'task', lane: 'a', waitingOn: `Tal's pick on ${BOARD}` })] },
    { id: 'todo', name: 'To do', tasks: [] },
    { id: 'done', name: 'Done', tasks: [] },
  ],
};
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));
