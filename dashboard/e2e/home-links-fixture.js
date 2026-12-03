#!/usr/bin/env node
// Synthetic CH_HOME for the Home links e2e (PRO147): the memory fixture plus six open questions and a
// ticket in review, so "Needs you" has an "and N more", and enough closed tickets for "Finished lately".
//   node dashboard/e2e/home-links-fixture.js <dir>     (then CH_HOME=<dir> PORT=3146 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: home-links-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-memory-fixture.js'), dir]);
const file = path.join(dir, 'tasks.json');
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const section = (id) => {
  let s = doc.sections.find(x => x.id === id);
  if (!s) doc.sections.push(s = { id, name: id, tasks: [] });
  return s;
};
const todo = section('todo').tasks.filter(t => t.project === 'bakery');
const now = new Date().toISOString();
section('review').tasks.push({ ...todo[0], id: 'BAK90', title: 'Receipt printer', reviewNotes: [],
  checks: [{ text: 'It prints', checked: false }], result: { at: '2026-10-01T09:00:00Z', shipped: ['Prints'] },
  history: [{ event: 'moved', to: 'review', at: '2026-10-01T09:00:00Z' }] });
todo.slice(10, 16).forEach((t, i) => {
  t.asks = [{ n: 1, state: 'open', text: `Question ${i + 1}: round or square?`, at: `2026-11-0${i + 1}T09:00:00Z`,
    options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }] }];
});
for (let i = 91; i < 99; i++) {
  section('done').tasks.push({ ...todo[1], id: `BAK${i}`, title: `Closed shelf ${i}`, reviewNotes: [], checked: true, history: [{ event: 'moved', to: 'done', at: now }] });
}
// Six Ready epics, so "On the agenda" has an "and N more".
for (let i = 71; i < 77; i++) {
  section('todo').tasks.push({ ...todo[2], id: `BAK${i}`, title: `Oven shelf ${i}`, reviewNotes: [], labels: ['auto'] },
    { ...todo[2], id: `BAK${i}0`, title: `Shelf part ${i}`, type: 'task', parentId: `BAK${i}`, reviewNotes: [],
      description: '## In plain words\n**How to check it:** open the page and look.' });
}
fs.writeFileSync(file, JSON.stringify(doc, null, 2));
