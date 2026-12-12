#!/usr/bin/env node
// Synthetic CH_HOME for the late-data-flash e2e (PRO177): one review ticket with a PR link and a check that names a
// project (both build lines arrive late), and one old archived ticket (a stub until opened).
//   node dashboard/e2e/late-data-flash-fixture.js <dir>     (then CH_HOME=<dir> node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: late-data-flash-fixture.js <dir>'); process.exit(2); }

const at = '2026-01-05T10:00:00.000Z';
const tk = (id, extra) => ({ id, title: `Sample ticket ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], created: '2026-01-01', updated: '2026-01-02', ...extra });
const doc = {
  version: 1, ticketTypes: [], meta: {},
  sections: [
    { id: 'todo', name: 'To do', tasks: [tk('LF1')] },
    { id: 'review', name: 'Ready for review', tasks: [tk('LF2', {
      checked: true,
      links: [{ label: 'PR #1', url: 'https://github.com/acme/app/pull/1' }],
      result: { at, shipped: ['LF2: added a sample button'], ci: 'all passed' },
      checks: [{ text: 'Open the sample and look at the button', checked: false, addedAt: at, project: '/tmp/sample.demo' }],
    })] },
    { id: 'archive', name: 'Archive', tasks: [tk('LF3', {
      checked: true, description: 'A long archived description that only the full ticket carries.',
      history: [{ at, event: 'moved', from: 'review', to: 'done' }],
      links: [{ label: 'PR #2', url: 'https://github.com/acme/app/pull/2' }],
      result: { at, shipped: ['LF3: the sample shipped'], ci: 'all passed' },
      checks: [{ text: 'Look at the shipped sample', checked: true, addedAt: at }],
    })] },
  ],
};
fs.mkdirSync(path.join(dir, 'tasks.d', 'tickets'), { recursive: true });
const index = { ...doc, sections: doc.sections.map((s) => ({ ...s, tasks: s.tasks.map((t) => t.id) })) };
fs.writeFileSync(path.join(dir, 'tasks.d', 'index.json'), JSON.stringify(index, null, 2));
for (const s of doc.sections) for (const t of s.tasks) fs.writeFileSync(path.join(dir, 'tasks.d', 'tickets', `${t.id}.json`), JSON.stringify(t, null, 2));
// A build rule for the PR link, so the note's line is held while it is looked up (the e2e answers the lookup itself).
const rule = { repo: dir, prPattern: 'github.com/acme/app/pull/', buildCommit: { file: path.join(dir, 'installed-build.txt') } };
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ buildFreshness: [rule] }));
