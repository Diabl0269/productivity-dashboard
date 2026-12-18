#!/usr/bin/env node
// Synthetic CH_HOME for the Checks tab e2e (PRO143). Ids are real ticket ids (letters then digits): the page saves ticks per ticket.
//   node dashboard/e2e/checks-page-fixture.js <dir>     (prints nothing; then CH_HOME=<dir> PORT=3142 node serve.js)
//   COPEN1   review ticket, 2 checks, one ticked                          -> shows
//   CDONE1   review ticket, all checks ticked, one unsent note (stays in review) -> hidden by default, "finished" with the switch off
//   EPART1   in-progress epic with one unticked check                     -> shows
//   CTICKB1  in-progress task with one unticked check, entered after EPART1 (AGE454: the side layout's selection moves to it when EPART1 leaves)
//   AGE472 kinds (each gives the Checks page one group; default Group: Effort, Sort: Shortest first):
//   CAUDIO1  task, one unticked audio check (Listen, ~3 min, added 11-02)
//   CKID1    task, child of the in-progress epic EPART1, one unticked still (Look, ~1 min, "epic still open")
//   CHARD1   task, one unticked check "Plug in the hardware controller and turn the knob" (In person, ~10 min)
//   CHELD1   task, one unticked check held on an unmerged PR (Waiting, no estimate)
//   Default order: COPEN1, CKID1 | CAUDIO1 | EPART1, CTICKB1 | CHARD1 | CHELD1 (kind groups, then entered order).
//   AGE489 decisions (answered in place, shown first in the Decisions group; their li ids are item keys):
//   CREAD1   todo task with an "Interpretation:" line                     -> Reading, ~1 min   (key interp:CREAD1#I1)
//   CASK1    todo task, one open ask with two options and a board to read -> Question, ~1 min (key ask:CASK1#1)
//   CASK2    like CASK1, asked a day later (the e2e answers it for good in the sidebar layout and CASK1 in the top bar one)
//   CPICK1   task under the in-progress epic EPART1, a design pick with a canvas, no question -> Pick, ~3 min (key pick:CPICK1)
//   FRO9     done ticket named in COPEN1's second check, which also carries a board link and a still -> its id is a button (FRO2246)
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: checks-page-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });

const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
const check = (text, checked, addedAt) => ({ text, checked, addedAt, noProject: 'synthetic fixture, nothing to open' });
const base = (id, extra) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', subtasks: [], description: PLAIN, created: '2026-10-15', updated: '2026-11-05', ...extra });
const result = at => ({ at, shipped: ['shipped something'], ci: 'all passed' });

const doc = {
  version: 1,
  meta: { dailyPlan: { date: '2026-11-06', taskIds: [], carriedIds: [] } },
  sections: [
    {
      id: 'review',
      name: 'Ready for review',
      tasks: [
        base('COPEN1', { type: 'task', result: result('2026-11-01T10:00:00Z'), checks: [check('Open it and look', true, '2026-11-01T10:00:00Z'), { ...check('Try the second thing, as in FRO9 and A4', false, '2026-11-01T10:00:00Z'), link: { label: 'Design board', url: 'https://claude.ai/artifact/example' }, image: 'COPEN1/still.png' }] }),
        base('CDONE1', {
          type: 'task',
          result: result('2026-10-20T10:00:00Z'),
          checks: [check('Everything looks right', true, '2026-10-20T10:00:00Z')],
          reviewNotes: [{ n: 1, text: 'One thing to file later', state: 'new', at: '2026-11-05T10:00:00Z' }],
        }),
      ],
    },
    {
      id: 'todo',
      name: 'To do',
      tasks: [
        base('CREAD1', { type: 'task', description: `${PLAIN}\nInterpretation: the shelf means the top one` }),
        base('CASK1', { type: 'task', asks: [{ n: 1, state: 'open', text: 'Round or square stand?', at: '2026-11-09T09:00:00Z', options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }], media: { board: 'https://claude.ai/artifact/example' } }] }),
        base('CASK2', { type: 'task', asks: [{ n: 1, state: 'open', text: 'Glass or steel case?', at: '2026-11-10T09:00:00Z', options: [{ key: 'A', text: 'Glass' }, { key: 'B', text: 'Steel' }], media: { board: 'https://claude.ai/artifact/example' } }] }),
      ],
    },
    { id: 'done', name: 'Done', tasks: [base('FRO9', { type: 'task', checked: true })] },
    {
      id: 'in-progress',
      name: 'In progress',
      tasks: [
        base('EPART1', { type: 'epic', lane: 'a', result: result('2026-11-03T10:00:00Z'), checks: [check('Listen to the result', false, '2026-11-03T10:00:00Z')] }),
        base('CAUDIO1', { type: 'task', result: result('2026-11-02T10:00:00Z'), checks: [{ ...check('Listen to the new sound', false, '2026-11-02T10:00:00Z'), audio: 'CAUDIO1/clip.wav' }] }),
        base('CKID1', { type: 'task', parentId: 'EPART1', result: result('2026-11-06T10:00:00Z'), checks: [{ ...check('Look at the child result', false, '2026-11-06T10:00:00Z'), image: 'COPEN1/still.png' }] }),
        base('CHARD1', { type: 'task', result: result('2026-11-07T10:00:00Z'), checks: [check('Plug in the hardware controller and turn the knob', false, '2026-11-07T10:00:00Z')] }),
        base('CHELD1', { type: 'task', result: result('2026-11-08T10:00:00Z'), checks: [{ ...check('Try the branch build', false, '2026-11-08T10:00:00Z'), heldPr: { pr: 'https://github.com/example/repo/pull/1', branch: 'b' } }] }),
        base('CPICK1', { type: 'task', parentId: 'EPART1', title: 'Co-task: pick the look', links: [{ label: 'Design canvas', url: 'https://claude.ai/artifact/example' }] }),
        base('CTICKB1', { type: 'epic', lane: 'b', result: result('2026-11-04T10:00:00Z'), checks: [check('Look at the second result', false, '2026-11-04T10:00:00Z')] }),
      ],
    },
  ],
};
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));
// A 1x1 PNG for COPEN1's still.
fs.mkdirSync(path.join(dir, 'evidence', 'COPEN1'), { recursive: true });
fs.writeFileSync(path.join(dir, 'evidence', 'COPEN1', 'still.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
// A tiny silent WAV for CAUDIO1's clip.
fs.mkdirSync(path.join(dir, 'evidence', 'CAUDIO1'), { recursive: true });
const wav = Buffer.alloc(44);
wav.write('RIFF', 0); wav.writeUInt32LE(36, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36);
fs.writeFileSync(path.join(dir, 'evidence', 'CAUDIO1', 'clip.wav'), wav);
