#!/usr/bin/env node
// Synthetic CH_HOME for the layout toggle e2e (AGE454): the Home links fixture (every Home view has content) plus
// 25 tickets in review, each with two checks only the person can tick, so the Checks page is long enough to be unreadable
// when every row is open.
//   node dashboard/e2e/layout-toggle-fixture.js <dir>     (then CH_HOME=<dir> PORT=3454 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: layout-toggle-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-links-fixture.js'), dir]);
const file = path.join(dir, 'tasks.json');
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
let review = doc.sections.find(s => s.id === 'review');
if (!review) doc.sections.push(review = { id: 'review', name: 'Ready for review', tasks: [] });
const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
for (let i = 1; i <= 25; i++) {
  const day = String(i).padStart(2, '0');
  review.tasks.push({
    id: `LT${i}`, title: `Layout ticket ${i}`, type: 'task', checked: false, priority: 'medium', subtasks: [], description: PLAIN,
    created: '2026-10-01', updated: '2026-11-05',
    result: { at: `2026-10-${day}T10:00:00Z`, shipped: [`Shipped thing ${i}`], ci: 'all passed' },
    checks: [
      { text: `Open the first thing of ${i}`, checked: i % 5 === 0, addedAt: `2026-10-${day}T10:00:00Z`, noProject: 'synthetic fixture, nothing to open' },
      { text: `Try the second thing of ${i}`, checked: false, addedAt: `2026-10-${day}T10:00:00Z`, noProject: 'synthetic fixture, nothing to open' },
    ],
  });
}
fs.writeFileSync(file, JSON.stringify(doc, null, 2));
