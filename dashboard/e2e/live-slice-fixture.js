#!/usr/bin/env node
// Synthetic CH_HOME for the live-slice e2e (PRO168): a few open tickets and old archived tickets with long descriptions.
//   node dashboard/e2e/live-slice-fixture.js <dir>     (then CH_HOME=<dir> node serve.js <port>)
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: live-slice-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(path.join(dir, 'tasks.d', 'tickets'), { recursive: true });

const tk = (id, extra) => ({ id, title: `Open ticket ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], created: '2026-01-01', updated: '2026-01-02', ...extra });
const old = (id, word) => tk(id, {
  title: `Old archived ${word}`, checked: true,
  description: `Archive description mentioning ${word}-zebra-marker so only a full ticket matches it.`,
  history: [{ at: '2026-01-05T10:00:00.000Z', event: 'moved', from: 'review', to: 'done' }],
});
const doc = {
  version: 1, ticketTypes: [], meta: {},
  sections: [
    { id: 'todo', name: 'To do', tasks: [tk('LV1'), tk('LV2')] },
    { id: 'archive', name: 'Archive', tasks: [old('LV10', 'pomegranate'), old('LV11', 'quince'), old('LV12', 'kumquat')] },
  ],
};
const index = { ...doc, sections: doc.sections.map((s) => ({ ...s, tasks: s.tasks.map((t) => t.id) })) };
fs.writeFileSync(path.join(dir, 'tasks.d', 'index.json'), JSON.stringify(index, null, 2));
for (const s of doc.sections) for (const t of s.tasks) fs.writeFileSync(path.join(dir, 'tasks.d', 'tickets', `${t.id}.json`), JSON.stringify(t, null, 2));
fs.writeFileSync(path.join(dir, 'config.json'), '{}');
