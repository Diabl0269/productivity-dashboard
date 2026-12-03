#!/usr/bin/env node
// Synthetic CH_HOME for the Home memory (PRO141) and Notes filter (PRO145) e2es.
//   node dashboard/e2e/home-memory-fixture.js <dir>     (then CH_HOME=<dir> PORT=3145 node serve.js)
// cli/test/fixtures/tasks.sample.json plus, for project `bakery` (home.config.example.json):
// 60 epics (enough to scroll Tickets), one free note, one review note on a check, one on a ticket.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: home-memory-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });

const doc = JSON.parse(fs.readFileSync(path.join(root, 'cli', 'test', 'fixtures', 'tasks.sample.json'), 'utf8'));
const at = '2026-11-05T10:00:00Z';
const epic = (n, extra) => ({
  id: `BAK${n}`, title: `Till receipt ${n}`, type: 'epic', project: 'bakery', lane: 'counter', checked: false,
  priority: 'medium', subtasks: [], description: 'Synthetic fixture.', created: '2026-11-01', updated: '2026-11-05', ...extra,
});
const todo = Array.from({ length: 60 }, (_, i) => epic(i + 1));
todo[0].reviewNotes = [{ n: 1, at, text: 'Receipt font is small', kind: 'fix', state: 'new', check: 'Print a receipt' }];
todo[1].reviewNotes = [{ n: 1, at, text: 'Add a tip line', kind: 'idea', state: 'new' }];
let target = doc.sections.find(s => s.id === 'todo');
if (!target) doc.sections.push(target = { id: 'todo', name: 'To do', tasks: [] });
target.tasks.push(...todo);
doc.meta = { ...doc.meta, freeNotes: [{ n: 1, at, text: 'Try a rye special', kind: 'idea', state: 'new', project: 'bakery' }] };

fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));
const home = path.join(dir, 'home.config.json');
fs.copyFileSync(path.join(root, 'home.config.example.json'), home);
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ home: { bakery: home } }, null, 2));
