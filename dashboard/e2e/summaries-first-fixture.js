#!/usr/bin/env node
// Synthetic CH_HOME for the summaries-first e2e (PRO200): cold tickets with long descriptions in To do, an epic whose
// children say "How to check it", and one hot ticket (an open check) next to them. Split layout, so the change feed runs.
//   node dashboard/e2e/summaries-first-fixture.js <dir>     (then CH_HOME=<dir> PORT=3155 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: summaries-first-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(path.join(dir, 'tasks.d', 'tickets'), { recursive: true });

const tk = (id, extra) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], created: '2026-01-01', updated: '2026-01-02', ...extra });
const HOW = '## In plain words\n**What you\'ll notice:** the shelf is tidy.\n**How to check it:** open the shelf.\n';
const long = (word) => `First line of the card for ${word}.\n\n${'Filler text that only the full ticket carries. '.repeat(30)}\nThe word ${word}-deepmarker sits at the end, past any preview.`;
const doc = {
  version: 1, ticketTypes: [], meta: {},
  sections: [
    { id: 'todo', name: 'To do', tasks: [
      tk('SF1', { title: 'Cold ticket with a long text', description: long('saffron') }),
      tk('SF2', { title: 'Another cold ticket', description: long('cardamom') }),
      tk('SF3', { title: 'Hot ticket with a check', description: 'hot text', checks: [{ text: 'look at it', checked: false }] }),
      tk('SE1', { type: 'epic', title: 'Shelf epic', labels: ['auto'], description: HOW }),
      tk('SE2', { parentId: 'SE1', title: 'Shelf child one', description: HOW }),
      tk('SE3', { parentId: 'SE1', title: 'Shelf child two', description: HOW }),
    ] },
    { id: 'done', name: 'Done', tasks: [] },
  ],
};
const index = { ...doc, sections: doc.sections.map((s) => ({ ...s, tasks: s.tasks.map((t) => t.id) })) };
fs.writeFileSync(path.join(dir, 'tasks.d', 'index.json'), JSON.stringify(index, null, 2));
for (const s of doc.sections) for (const t of s.tasks) fs.writeFileSync(path.join(dir, 'tasks.d', 'tickets', `${t.id}.json`), JSON.stringify(t, null, 2));
fs.writeFileSync(path.join(dir, 'config.json'), '{}');
