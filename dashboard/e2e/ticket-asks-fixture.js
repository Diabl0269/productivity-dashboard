#!/usr/bin/env node
// Synthetic CH_HOME for the ticket-window questions e2e (AGE431): the Home memory fixture plus a ticket with an
// open question (two options), an epic in progress whose child has one, and a ticket with an interpretation.
//   node dashboard/e2e/ticket-asks-fixture.js <dir>     (then CH_HOME=<dir> PORT=3147 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: ticket-asks-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-memory-fixture.js'), dir]);
const file = path.join(dir, 'tasks.json');
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const section = (id) => {
  let s = doc.sections.find(x => x.id === id);
  if (!s) doc.sections.push(s = { id, name: id, tasks: [] });
  return s;
};
const base = section('todo').tasks.find(t => t.project === 'bakery');
const now = new Date().toISOString();
const CASE_CHECK = 'The case material';
const mk = (id, title, extra) => ({ ...base, id, title, type: 'task', reviewNotes: [], checks: [], asks: [], parentId: undefined, ...extra });
const ask = (text) => ({ n: 1, state: 'open', text, at: '2026-11-01T09:00:00Z', options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }] });
section('todo').tasks.push(
  mk('BAK301', 'Cake stand shape', { asks: [ask('Round or square stand?')] }),
  mk('BAK303', 'Pastry case child', { parentId: 'BAK302', asks: [{ ...ask('Glass or steel case?'), checkRefs: [{ id: 'BAK302', text: CASE_CHECK }] }] }),
  mk('BAK306', 'Pastry light child', { parentId: 'BAK302', asks: [ask('Warm or cool light?')] }),
  mk('BAK304', 'Bread slicer', { description: 'Interpretation: the slicer means the bread cutter.' }),
  mk('BAK305', 'Plain ticket with no question'));
section('in-progress').tasks.push(mk('BAK302', 'Pastry case epic', {
  type: 'epic', history: [{ event: 'moved', to: 'in-progress', at: now }],
  checks: [{ text: 'Shelf height looks right', checked: true, addedAt: now }, { text: CASE_CHECK, checked: false, addedAt: now, noProject: 'synthetic' }],
}));
section('review').tasks.push(mk('BAK307', 'Oven timer', {
  history: [{ event: 'moved', to: 'review', at: now }], result: { at: now, shipped: ['the timer'] },
  checks: [{ text: 'The bell rings once', checked: false, addedAt: now, noProject: 'synthetic' }, { text: 'The dial turns', checked: false, addedAt: now, noProject: 'synthetic' }],
}));
fs.writeFileSync(file, JSON.stringify(doc, null, 2));
