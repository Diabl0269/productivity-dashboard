#!/usr/bin/env node
// Synthetic CH_HOME for the one-card-two-files e2e: the memory fixture's bakery project, with its queues replaced by
// ONE "Videos" card showing two markdown files (parts "Short" and "Homepage clip") and an info text.
//   node dashboard/e2e/videos-card-fixture.js <dir>     (then CH_HOME=<dir> PORT=3148 node serve.js)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: videos-card-fixture.js <dir>'); process.exit(2); }
execFileSync(process.execPath, [path.join(__dirname, 'home-memory-fixture.js'), dir]);
fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
fs.writeFileSync(path.join(dir, 'docs', 'shorts.md'), '# Upcoming shorts\n\n## Rye crumb close-up\n- status: idea\n- length: 20s\n\n## Bagel boil\n- length: 30s\n\n## Scone rise\n- status: planned\n');
fs.writeFileSync(path.join(dir, 'docs', 'clips.md'), '# Homepage clips\n\n## Oven preview\n- status: idea\n\n## Till demo\n- length: 8s\n');
const file = path.join(dir, 'home.config.json');
const home = JSON.parse(fs.readFileSync(file, 'utf8'));
home.queues = [{
  id: 'videos', title: 'Videos', show: 6,
  parts: [
    { id: 'shorts', label: 'Short', heading: 'Shorts', file: 'docs/shorts.md', dropAs: 'skipped' },
    { id: 'homepage-clips', label: 'Homepage clip', heading: 'Homepage clips', file: 'docs/clips.md', dropAs: 'skipped' },
  ],
  info: 'How videos get made.\nShorts: every Monday the weekly run plans the next short and asks you on a card. After your go, the sound is made first and sent to you as a clip to approve. Once you approve it, the video records overnight (22:00-07:00, Mac idle) and comes back as one watch card. You post it with /publish-short.\nA format whose sound you approved 3 times in a row with no notes skips the sound step; a sound note brings it back.\nHomepage clips: short feature clips for the website, also sound first, then video.',
}];
fs.writeFileSync(file, JSON.stringify(home, null, 2));
