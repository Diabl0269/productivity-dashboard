#!/usr/bin/env node
// Synthetic CH_HOME for the Home Tickets filters e2e (PRO148): the Home links fixture plus eight `tf-` tickets that
// differ in label, project, blocked, open checks, notes, dates and one finished ticket with a description.
//   node dashboard/e2e/tickets-filters-fixture.js <dir>     (then CH_HOME=<dir> PORT=3248 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: tickets-filters-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-links-fixture.js'), dir]);
const file = path.join(dir, 'tasks.json');
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const section = (id) => {
  let s = doc.sections.find(x => x.id === id);
  if (!s) doc.sections.push(s = { id, name: id, tasks: [] });
  return s;
};
const today = new Date().toISOString().slice(0, 10);
doc.meta = { ...doc.meta, projects: [{ id: 'bakery', name: 'Bakery' }, { id: 'bakery-web', name: 'Bakery web', parentId: 'bakery' }] };
const tk = (n, title, extra) => ({ id: `TF${n}`, title: `tf-${title}`, type: 'task', project: 'bakery', checked: false, priority: 'medium',
  subtasks: [], created: '2026-11-01', updated: '2026-11-05', labels: [], ...extra });
section('todo').tasks.push(
  tk(1, 'alpha', { project: 'bakery-web', labels: ['auth'] }),
  tk(2, 'beta waits on alpha', { labels: ['auth', 'ui'], blockedBy: ['TF1'] }),
  tk(3, 'gamma flagged', { blocked: true }),
  tk(4, 'delta check', { checks: [{ text: 'It prints', checked: false }] }),
  tk(5, 'epsilon note', { reviewNotes: [{ n: 1, at: '2026-11-05T10:00:00Z', text: 'Font is small', kind: 'fix', state: 'new' }] }),
  tk(6, 'zeta old', { created: '2026-01-01', updated: '2026-01-02' }),
  tk(7, 'eta new', { created: today, updated: today }),
);
section('done').tasks.push(tk(8, 'theta finished', { checked: true, labels: ['auth'], description: 'Finished with quince-marker inside.' }));
fs.writeFileSync(file, JSON.stringify(doc, null, 2));
