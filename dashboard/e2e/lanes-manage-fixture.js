#!/usr/bin/env node
// Synthetic CH_HOME for the Lanes e2e (PRO148): the Home links fixture (open questions, tickets in review, Ready and
// in-progress epics) with lanes and model labels on the epics, so the Lanes filter row has something to narrow by.
//   node dashboard/e2e/lanes-manage-fixture.js <dir>     (then CH_HOME=<dir> PORT=3448 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: lanes-manage-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-links-fixture.js'), dir]);
const file = path.join(dir, 'tasks.json');
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const all = doc.sections.flatMap(s => s.tasks);
const byId = new Map(all.map(t => [t.id, t]));
const give = (id, lane, model) => {
  const t = byId.get(id);
  if (!t) throw new Error(`fixture: no ${id}`);
  t.lane = lane;
  t.labels = [...(t.labels || []).filter(l => !/^model:/i.test(l)), `model:${model}`];
};
// Ready epics (auto label): three in Frontend (sonnet), three in Backend (two sonnet, one opus)
['BAK71', 'BAK72', 'BAK73'].forEach(id => give(id, 'frontend', 'sonnet'));
['BAK74', 'BAK75'].forEach(id => give(id, 'backend', 'sonnet'));
give('BAK76', 'backend', 'opus');
// Idle in-progress epics: Frontend, opus
['BAK201', 'BAK202', 'BAK203'].forEach(id => give(id, 'frontend', 'opus'));
// The tickets in review and the epics holding the open questions
['BAK90', 'BAK80'].forEach(id => give(id, 'backend', 'opus'));
fs.writeFileSync(file, JSON.stringify(doc, null, 2));
