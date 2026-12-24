#!/usr/bin/env node
// Synthetic CH_HOME for the Hide finished (Checks page) / Home notice e2e (AGE306, AGE307).
//   node dashboard/e2e/hide-finished-fixture.js <dir>     (then CH_HOME=<dir> PORT=3144 node serve.js)
// Review rows are the shapes real epics have (notes, asks, needs-tal lines on a card whose checks are all ticked):
//   H-OPEN  one check unticked                          -> shows
//   H-NOTE  all ticked + an unsent note                 -> hidden
//   H-ASK   all ticked + an open ask                    -> card hidden, its ask card stays
//   H-LINE  all ticked + a needs-tal Unverified line    -> shows, with the line (PRO159)
//   H-PLAIN all ticked, nothing else                    -> hidden
//   H-ZERO  no checks                                   -> shows (compact row: moving it to Done is the action)
// Home: project `bakery` with a home.config.json that has three problems (several lines in the notice card).
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: hide-finished-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });

const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
const check = (text, checked) => ({ text, checked, addedAt: '2026-11-01T10:00:00Z', noProject: 'synthetic fixture, nothing to open' });
const base = (id, extra) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', subtasks: [], description: PLAIN, created: '2026-10-15', updated: '2026-11-05', type: 'epic', project: 'bakery', ...extra });
const result = extra => ({ at: '2026-11-01T10:00:00Z', shipped: ['shipped something'], ci: 'all passed', ...extra });

const doc = {
  version: 1,
  meta: { dailyPlan: { date: '2026-11-06', taskIds: [], carriedIds: [] } },
  sections: [
    { id: 'review', name: 'Ready for review', tasks: [
      base('H-OPEN', { result: result(), checks: [check('Look at it', true), check('Look at the other thing', false)] }),
      base('H-NOTE', { result: result(), checks: [check('Looks right', true)], reviewNotes: [{ n: 1, text: 'File this later', state: 'new', at: '2026-11-05T10:00:00Z' }] }),
      base('H-ASK', { result: result(), checks: [check('Looks right', true)], asks: [{ n: 1, at: '2026-11-02T10:00:00Z', text: 'Which loaf?', state: 'open', details: 'Pick the loaf in the Bakery card; the choice changes the shop window and cannot be undone later.', options: [{ key: 'A', text: 'Rye' }, { key: 'B', text: 'Spelt' }] }] }),
      base('H-LINE', { result: result({ unverified: ['needs-tal: taste: is the crust colour right?'] }), checks: [check('Looks right', true)] }),
      base('H-PLAIN', { result: result(), checks: [check('Looks right', true), check('Also right', true)] }),
      base('H-ZERO', { type: 'task', result: result() }),
    ] },
    { id: 'in-progress', name: 'In progress', tasks: [base('H-LANE', { lane: 'a' })] },
    { id: 'todo', name: 'To do', tasks: [] },
    { id: 'done', name: 'Done', tasks: [] },
  ],
};
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));

const home = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'home.config.example.json'), 'utf8'));
home.bogusOne = 1;
home.bogusTwo = 2;
home.bogusThree = 3;
fs.writeFileSync(path.join(dir, 'home.config.json'), JSON.stringify(home, null, 2));
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ home: { bakery: path.join(dir, 'home.config.json') } }, null, 2));
