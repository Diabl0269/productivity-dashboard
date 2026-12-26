#!/usr/bin/env node
// Synthetic CH_HOME for check-player.e2e.js and check-player-elsewhere.e2e.js (PRO245). Needs ffmpeg for the clips.
//   node dashboard/e2e/check-player-fixture.js <dir>     (then CH_HOME=<dir> PORT=3150 node serve.js)
//   T2  in review: two clip checks (ticking both moves it to Done)
//   T3  in progress: one still check
//   T9  epic in progress: clip + still, a clip file that is missing, a clip with badge, board link and project, a sound check
//          (not a look) and a check an open question links (not played)
//   T8  holds that question
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: check-player-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(path.join(dir, 'evidence', 'P'), { recursive: true });
const file = name => path.join(dir, 'evidence', 'P', name);
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', ...args]);
ffmpeg('-i', 'testsrc=duration=4:size=640x360:rate=25', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file('a.mp4'));
ffmpeg('-i', 'testsrc2=duration=3:size=360x480:rate=25', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file('b.mp4'));
ffmpeg('-i', 'smptebars=size=1280x800', '-frames:v', '1', file('still.png'));
ffmpeg('-i', 'sine=duration=1', file('sound.wav'));
fs.writeFileSync(file('look.agsproj'), '{}');

const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
const at = d => `2026-11-0${d}T10:00:00Z`;
const check = (text, d, extra) => ({ text, checked: false, addedAt: at(d), ...extra });
const none = { noProject: 'synthetic fixture, nothing to open' };
const base = (id, extra) => ({ id, title: `Sample ticket ${id}`, type: 'task', checked: false, priority: 'medium', subtasks: [], description: PLAIN, created: '2026-10-15', updated: '2026-11-05', ...extra });
const doc = {
  version: 1,
  meta: { dailyPlan: { date: '2026-11-06', taskIds: [], carriedIds: [] } },
  sections: [
    { id: 'review', name: 'Ready for review', tasks: [
      base('T2', { result: { at: at(1), shipped: ['shipped'], ci: 'all passed' }, checks: [
        check('Does the first square slide in?', 1, { video: 'P/a.mp4', ...none }),
        check('Does the second square slide out?', 1, { video: 'P/b.mp4', ...none }),
      ] }),
    ] },
    { id: 'todo', name: 'To do', tasks: [
      base('T8', { asks: [{ n: 1, state: 'open', at: at(2), text: 'Round or square corners?', details: 'A question linked to one check of the sample epic, so the player leaves that check out.', options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }], checkRefs: [{ id: 'T9', text: 'Are the corners right?' }] }] }),
    ] },
    { id: 'in-progress', name: 'In progress', tasks: [
      base('T3', { result: { at: at(3), shipped: ['shipped'] }, checks: [check('Does the still look sharp?', 3, { image: 'P/still.png', ...none })] }),
      base('T9', { type: 'epic', lane: 'sample', checks: [
        check('T3: does the clip match the still?', 4, { video: 'P/a.mp4', image: 'P/still.png', ...none }),
        check('Is the missing clip handled?', 4, { video: 'P/missing.mp4', ...none }),
        check('Does the last clip loop cleanly?', 4, { video: 'P/b.mp4', project: 'P/look.agsproj', link: { url: 'https://claude.ai/artifact/example', label: 'Design board' }, agentVerified: { at: at(4), by: 'agent', result: 'pass', note: 'frames compared' } }),
        check('Listen for the tone', 4, { audio: 'P/sound.wav', ...none }),
        check('Are the corners right?', 4, { video: 'P/a.mp4', ...none }),
      ] }),
    ] },
    { id: 'done', name: 'Done', tasks: [] },
  ],
};
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));
