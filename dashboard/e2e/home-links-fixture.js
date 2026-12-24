#!/usr/bin/env node
// Synthetic CH_HOME for the Home links e2e (PRO147, PRO158): the memory fixture plus six open questions (two with
// a tag), a reading to confirm and a design pick (their rows jump to the Checks page), two tickets in review (one card taller than the window), and enough closed
// tickets, Ready epics, idle in-progress epics and notes that every Overview card has an "and N more".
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
  checks: [{ text: 'It prints', checked: false, link: { label: 'Receipt board', url: 'https://example.com/board' },
    noVideo: 'a printer, nothing to film', agentVerified: { at: '2026-10-01T09:30:00Z', result: 'pass', note: 'ran it' } },
    { text: 'It cuts the paper', checked: false, noRef: 'no reference printer' }], result: { at: '2026-10-01T09:00:00Z', shipped: ['Prints'] },
  history: [{ event: 'moved', to: 'review', at: '2026-10-01T09:00:00Z' }] });
// PRO158: a check card taller than a 720px window, entered review after BAK90 so BAK90 stays the oldest row.
section('review').tasks.push({ ...todo[0], id: 'BAK80', title: 'Long till checklist', reviewNotes: [],
  // PRO189: a 35-line result above a grid whose first 24 checks are ticked, so the first check to do sits far below the fold.
  checks: Array.from({ length: 30 }, (_, i) => ({ text: `Till step ${i + 1} behaves`, checked: i < 24 })),
  result: { at: '2026-10-02T09:00:00Z', shipped: Array.from({ length: 35 }, (_, i) => `Shipped line ${i + 1} of the till rework`) }, history: [{ event: 'moved', to: 'review', at: '2026-10-02T09:00:00Z' }] });
// Idle in-progress epics: "Running now" lists them, so it has an "and N more" too.
for (let i = 201; i < 207; i++) {
  section('in-progress').tasks.push({ ...todo[3], id: `BAK${i}`, title: `Idle shelf ${i}`, reviewNotes: [], history: [{ event: 'moved', to: 'in-progress', at: now }] });
}
todo.slice(10, 16).forEach((t, i) => {
  t.asks = [{ n: 1, state: 'open', text: `Question ${i + 1}: round or square?`, at: `2026-11-0${i + 1}T09:00:00Z`,
    options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }], ...(i < 2 ? { tag: i ? 'taste' : 'design' } : {}) }];
});
for (let i = 91; i < 99; i++) {
  section('done').tasks.push({ ...todo[1], id: `BAK${i}`, title: `Closed shelf ${i}`, reviewNotes: [], checked: true, history: [{ event: 'moved', to: 'done', at: now }] });
}
// AGE474: a reading to confirm and a design pick: their Overview rows jump to the Checks page.
section('todo').tasks.push({ ...todo[2], id: 'BAK301', title: 'Shelf height', type: 'task', reviewNotes: [],
  description: '## In plain words\nA shelf.\nInterpretation: the shelf means the top one' });
section('in-progress').tasks.push({ ...todo[2], id: 'BAK302', title: 'Co-task: pick the look', type: 'task', parentId: 'BAK201', reviewNotes: [],
  links: [{ label: 'Design canvas', url: 'https://claude.ai/artifact/example' }] });
// Six Ready epics, so "On the agenda" has an "and N more".
for (let i = 71; i < 77; i++) {
  section('todo').tasks.push({ ...todo[2], id: `BAK${i}`, title: `Oven shelf ${i}`, reviewNotes: [], labels: ['auto'] },
    { ...todo[2], id: `BAK${i}0`, title: `Shelf part ${i}`, type: 'task', parentId: `BAK${i}`, reviewNotes: [],
      description: '## In plain words\n**How to check it:** open the page and look.' });
}
fs.writeFileSync(file, JSON.stringify(doc, null, 2));
