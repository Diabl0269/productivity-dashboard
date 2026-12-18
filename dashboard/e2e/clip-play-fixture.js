#!/usr/bin/env node
// Synthetic CH_HOME for the clip-plays e2e (PRO208, kind clip-unplayable-on-card).
//   node dashboard/e2e/clip-play-fixture.js <dir> [<wav to use instead of the generated tone>]
//   CL1 in-progress ticket with an open ask whose media.audio is a clip
//   CL2 review ticket whose check carries a clip
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: clip-play-fixture.js <dir> [wav]'); process.exit(2); }
fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });

// 3 s of a 440 Hz tone, PCM16 mono 44.1 kHz, plain 44-byte header (a LIST chunk like ffmpeg writes is covered by passing a real file).
function tone() {
  const rate = 44100; const n = rate * 3; const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  return buf;
}
const src = process.argv[3];
fs.writeFileSync(path.join(dir, 'evidence', 'clip.wav'), src ? fs.readFileSync(src) : tone());

const PLAIN = "## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** listen\n\n## Technical detail (for Claude)\nz";
const base = (id, extra) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', subtasks: [], description: PLAIN, created: '2026-10-15', updated: '2026-11-05', type: 'task', ...extra });
const DETAILS = 'Press play on the clip under the question and listen to the whole tone; the answer decides which one is kept.';
const doc = {
  version: 1,
  meta: { dailyPlan: { date: '2026-11-06', taskIds: [], carriedIds: [] } },
  sections: [
    { id: 'review', name: 'Ready for review', tasks: [
      base('T2', { result: { at: '2026-11-01T10:00:00Z', shipped: ['shipped'], ci: 'all passed' }, checks: [{ text: 'Listen: does the tone sound steady?', checked: false, addedAt: '2026-11-01T10:00:00Z', audio: 'clip.wav', noProject: 'synthetic fixture, nothing to open' }] }),
    ] },
    { id: 'in-progress', name: 'In progress', tasks: [
      base('T1', { project: 'productivity', asks: [{ n: 1, at: '2026-11-02T10:00:00Z', text: 'Keep the tone as it is?', state: 'open', details: DETAILS, media: { audio: 'clip.wav' } }] }),
    ] },
    { id: 'todo', name: 'To do', tasks: [] },
    { id: 'done', name: 'Done', tasks: [] },
  ],
};
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify(doc, null, 2));
