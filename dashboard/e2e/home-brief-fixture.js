#!/usr/bin/env node
// Synthetic CH_HOME for the How it works brief e2e (AGE426): the memory fixture's tasks plus a bakery map where
// "counter" has a long page and a brief, "till" has a brief and no page (so the parent's page would show),
// "drawer" has only a `what`, and "display" has no page anywhere.
//   node dashboard/e2e/home-brief-fixture.js <dir>     (then CH_HOME=<dir> PORT=3147 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: home-brief-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-memory-fixture.js'), dir]);
const long = Array.from({ length: 60 }, (_, i) => `PARENTPAGE sentence ${i + 1} explains the whole counter area in long and careful detail.`).join(' ');
fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
fs.writeFileSync(path.join(dir, 'pages', 'counter.md'), `---\ntitle: Counter, in full\nupdated: 2026-11-03\ncovers: []\n---\n\n## How the counter works\n\n${long}\n`);
const home = {
  version: 1, title: 'Corner Bakery',
  groups: [{
    id: 'shop', name: 'Shop floor',
    areas: [
      {
        id: 'counter', name: 'Counter & till', what: 'Where customers pay and get a receipt.', page: 'pages/counter.md',
        brief: ['Takes the order at the till', 'Adds up the bill', 'Prints the receipt'],
        parts: [
          { id: 'till', name: 'Till', what: 'Rings up one sale.', brief: ['Takes items from the order', 'Adds up the total', 'Sends the total to the card reader'] },
          { id: 'drawer', name: 'Cash drawer', what: 'Holds the cash for the day.' },
        ],
      },
      { id: 'display', name: 'Display case', what: 'Shows the bread for sale.', brief: ['Keeps the bread visible', 'Shows the price tags'] },
    ],
  }],
};
fs.writeFileSync(path.join(dir, 'home.config.json'), JSON.stringify(home, null, 2));
