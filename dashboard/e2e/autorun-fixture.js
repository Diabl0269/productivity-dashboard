#!/usr/bin/env node
// Adds a synthetic autorun.json (with an apiMode section and two made-up accounts) to a CH_HOME made by
// home-memory-fixture.js, for the Autorun card e2e (PRO172).
//   node dashboard/e2e/home-memory-fixture.js <dir> && node dashboard/e2e/autorun-fixture.js <dir>
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: autorun-fixture.js <dir>'); process.exit(2); }
fs.writeFileSync(path.join(dir, 'autorun.json'), JSON.stringify({
  maxRuns: 6, laneCap: 2, notes: 'kept as is',
  apiMode: {
    enabled: true, requireApproval: true, apiWeeklyCapUsd: 150, maxConcurrent: 2,
    accounts: [
      { name: 'account-one', keychainService: 'example-service-one', budgetUsd: 100 },
      { name: 'account-two', keychainService: 'example-service-two', budgetUsd: 50 },
    ],
  },
}, null, 2));
fs.rmSync(path.join(dir, 'autorun.off'), { force: true });
