#!/usr/bin/env node
// Synthetic CH_HOME for checks-many.e2e.js (AGE584): a Checks page as long as a real one, 60 items of every type.
//   node dashboard/e2e/checks-many-fixture.js <dir>     (prints nothing; then CH_HOME=<dir> PORT=3149 node serve.js)
//   24 decisions: MASK1..14 questions (MASK2 names a ticket in its text), MMRG1..2 merges, MREAD1..3 readings, MPICK1..5 picks
//   36 check tickets MCHK1..36: 1 to 6 open checks each, stills (odd ones), clips and by hand, every 6th in person; every 9th waits on an unmerged PR,
//      MCHK1..10 in review, the rest in progress. MCHK36 was added today, the others over the weeks before.
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: checks-many-fixture.js <dir>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });

const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** look\n\n## Technical detail (for Claude)\nz";
const DAY = 86400000;
const ago = days => new Date(Date.now() - days * DAY).toISOString();
const range = n => Array.from({ length: n }, (_, i) => i + 1);
const base = (id, extra) => ({ id, title: `Ticket ${id} with a title long enough to run past the end of a narrow line on the page`, type: 'task', checked: false, priority: 'medium', subtasks: [], description: PLAIN, created: '2026-10-15', updated: '2026-11-05', ...extra });
const DETAILS = 'Some background a reader needs before answering, written out over a couple of lines. '.repeat(4);
const BOARD = 'https://claude.ai/artifact/example';

const asks = range(14).map(n => base(`MASK${n}`, { asks: [{
  n: 1, state: 'open', at: ago(n), text: n === 2 ? 'Should this wait for MCHK3?' : `Question number ${n}: round or square?`, details: DETAILS,
  ...(n === 4 ? { tag: 'unblocks' } : {}),
  options: [{ key: 'A', text: 'Round' }, { key: 'B', text: 'Square' }], media: { board: BOARD },
}] }));
const merges = range(2).map(n => base(`MMRG${n}`, { asks: [{
  n: 1, state: 'open', at: ago(n), kind: 'merge', text: `Merge PR #${n}?`, mergePr: `https://github.com/example/repo/pull/${n}`, noMedia: 'nothing to show', details: DETAILS,
}] }));
const readings = range(3).map(n => base(`MREAD${n}`, { description: `${PLAIN}\nInterpretation: reading number ${n}` }));
const picks = range(5).map(n => base(`MPICK${n}`, { parentId: 'MEPIC1', title: `Co-task: pick look ${n}`, links: [{ label: 'Design canvas', url: BOARD }] }));

const KINDS = [{ image: 'MCHK/still.png' }, { audio: 'MCHK/clip.wav' }, {}, { hand: 'Plug in the hardware controller' }];
const checksOf = n => range(1 + (n % 6)).map((i) => {
  const { hand, ...media } = KINDS[(n + i) % (n % 6 === 0 ? 4 : n % 2 ? 1 : 3)];
  return {
    text: `${hand || 'Look at'} part ${i} of ${n}`, checked: false, addedAt: n === 36 ? ago(0) : ago(37 - n), noProject: 'synthetic fixture, nothing to open', ...media, ...(n === 5 ? { image: 'MCHK/slow.png' } : {}),
    ...(n % 9 === 0 ? { heldPr: { pr: `https://github.com/example/repo/pull/${100 + n}`, branch: 'b' } } : {}),
  };
});
const checks = range(36).map(n => base(`MCHK${n}`, { result: { at: ago(37 - n), shipped: [`shipped part ${n}`], ci: 'all passed' }, checks: checksOf(n) }));

const doc = {
  version: 1,
  meta: { dailyPlan: { date: '2026-11-06', taskIds: [], carriedIds: [] } },
  sections: [
    { id: 'review', name: 'Ready for review', tasks: checks.slice(0, 10) },
    { id: 'todo', name: 'To do', tasks: [...asks, ...merges, ...readings] },
    { id: 'in-progress', name: 'In progress', tasks: [base('MEPIC1', { type: 'epic', lane: 'a' }), ...picks, ...checks.slice(10)] },
  ],
};
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));
fs.mkdirSync(path.join(dir, 'evidence', 'MCHK'), { recursive: true });
// A still as big as a real screenshot: it must fit its card, not run out of it.
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = ~0;
  for (const byte of body) { crc ^= byte; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0); }
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(~crc >>> 0, body.length + 4);
  return out;
};
const size = Buffer.alloc(13);
size.writeUInt32BE(2880, 0); size.writeUInt32BE(1800, 4); size[8] = 1; // 1 bit per pixel, grey
fs.writeFileSync(path.join(dir, 'evidence', 'MCHK', 'still.png'), Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', size), chunk('IDAT', require('zlib').deflateSync(Buffer.alloc((2880 / 8 + 1) * 1800))), chunk('IEND', Buffer.alloc(0)),
]));
fs.copyFileSync(path.join(dir, 'evidence', 'MCHK', 'still.png'), path.join(dir, 'evidence', 'MCHK', 'slow.png')); // MCHK5's own, so no other row has it cached
const wav = Buffer.alloc(44);
wav.write('RIFF', 0); wav.writeUInt32LE(36, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36);
fs.writeFileSync(path.join(dir, 'evidence', 'MCHK', 'clip.wav'), wav);
