/**
 * cli/test/clip-level.test.js
 * FRO2816: two or more clips of one listening check must be level-matched (RMS within 1 dB), on
 * `ch tasks review` and `ch tasks update --check-audio`; the WAV reader reads 16/24-bit and float32.
 * Synthetic WAVs only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { wavRmsDb, clipLevelProblem } from '../lib/wav-level.js';

process.env.CH_NO_CHECK_PROJECT_GATE = '1';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SAMPLE = path.join(__dirname, 'fixtures/tasks.sample.json');
const CH_SCRIPT = path.resolve(__dirname, '../../ch');

/** A mono/stereo sine WAV whose RMS reads `db` dB (full scale 0 dB). */
function sineWav(db, { bits = 16, float = false, channels = 1, frames = 4800 } = {}) {
  const peak = Math.SQRT2 * 10 ** (db / 20);
  const bytes = bits / 8;
  const data = Buffer.alloc(frames * channels * bytes);
  let o = 0;
  for (let i = 0; i < frames; i++) {
    const v = peak * Math.sin(2 * Math.PI * 441 * i / 48000);
    for (let c = 0; c < channels; c++) {
      if (float) data.writeFloatLE(v, o);
      else if (bits === 16) data.writeInt16LE(Math.round(v * 32767), o);
      else if (bits === 24) data.writeIntLE(Math.round(v * 8388607), o, 3);
      o += bytes;
    }
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8, 'latin1');
  h.write('fmt ', 12, 'latin1'); h.writeUInt32LE(16, 16); h.writeUInt16LE(float ? 3 : 1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * channels * bytes, 28); h.writeUInt16LE(channels * bytes, 32); h.writeUInt16LE(bits, 34);
  h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

test('reader: 16-bit, 24-bit, float32 and stereo read the right dB', () => {
  for (const opts of [{ bits: 16 }, { bits: 24 }, { bits: 32, float: true }, { bits: 16, channels: 2 }]) {
    for (const db of [-18, -24.6, -6]) {
      assert.ok(Math.abs(wavRmsDb(sineWav(db, opts)) - db) < 0.05, `${JSON.stringify(opts)} ${db}`);
    }
  }
});

test('reader: not a WAV, truncated or silent is null', () => {
  assert.equal(wavRmsDb(Buffer.from('abc')), null);
  assert.equal(wavRmsDb(Buffer.from('ID3\u0004mp3 bytes that are not riff at all')), null);
  assert.equal(wavRmsDb(sineWav(-12).subarray(0, 300)), null);
  assert.equal(wavRmsDb(sineWav(-12)), wavRmsDb(sineWav(-12)));
  const silent = sineWav(-12); silent.fill(0, 44);
  assert.equal(wavRmsDb(silent), null);
});

test('clipLevelProblem: names every measured clip, skips unmeasured ones', () => {
  assert.equal(clipLevelProblem([{ label: 'a', db: -18 }, { label: 'b', db: -18.9 }], 'x'), null);
  assert.equal(clipLevelProblem([{ label: 'a', db: -18 }, { label: 'b', db: null }], 'x'), null);
  assert.match(clipLevelProblem([{ label: 'a', db: -18 }, { label: 'b', db: -24.6 }], 'x'), /"a" -18\.0 dB.*"b" -24\.6 dB.*6\.6 dB apart/);
});

function run(args, home) {
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env: { ...process.env, CH_HOME: home }, encoding: 'utf8' });
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? 2 };
}

function homeWith(files) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-level-test-'));
  fs.copyFileSync(FIXTURE_SAMPLE, path.join(home, 'tasks.json'));
  const dir = path.join(home, 'evidence', 'T1');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), buf);
  const doc = JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'));
  for (const s of doc.sections) for (const t of s.tasks) for (const st of t.subtasks || []) st.checked = true;
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  assert.equal(run(['tasks', 'update', 'T1', '--add-check', 'first?'], home).status, 0);
  return home;
}

const TEXT = 'Listen for ours and theirs: is ours as bright as theirs, at the same level?';
function review(home, clips, extra = []) {
  const args = ['tasks', 'review', 'T1', '--shipped', 'x', '--check', TEXT];
  for (const [label, f] of clips) args.push('--check-audio', `1=${label}=T1/${f}`);
  return run([...args, ...extra], home);
}
function update(home, clips, extra = []) {
  const args = ['tasks', 'update', 'T1'];
  for (const [label, f] of clips) args.push('--check-audio', `1=${label}=T1/${f}`);
  return run([...args, ...extra], home);
}

const FILES = { 'a.wav': sineWav(-18), 'near.wav': sineWav(-18.5), 'far.wav': sineWav(-24.6), 'mid.wav': sineWav(-20.2), 'fake.wav': Buffer.from('abc') };

test('review and update: 0.5 dB apart passes', () => {
  const home = homeWith(FILES);
  assert.equal(update(homeWith(FILES), [['ours', 'a.wav'], ['theirs', 'near.wav']]).status, 0);
  const r = review(home, [['ours', 'a.wav'], ['theirs', 'near.wav']], ['--check-no-video', '1=audio only']);
  assert.equal(r.status, 0, r.stderr);
});

test('review and update: 6.6 dB apart is refused, naming both clips and levels', () => {
  const home = homeWith(FILES);
  for (const r of [review(home, [['ours', 'a.wav'], ['theirs', 'far.wav']]), update(home, [['ours', 'a.wav'], ['theirs', 'far.wav']])]) {
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /"ours" -18\.0 dB/);
    assert.match(r.stderr, /"theirs" -24\.6 dB/);
    assert.match(r.stderr, /6\.6 dB apart/);
    assert.match(r.stderr, /Level-match/);
  }
  assert.equal(taskOfClips(home), undefined, 'nothing attached');
});

function taskOfClips(home) {
  const doc = JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'));
  for (const s of doc.sections) for (const t of s.tasks) if (t.id === 'T1') return t.checks[0].clips;
  return null;
}

test('two clips where one is not a WAV passes (it is not measured)', () => {
  const home = homeWith(FILES);
  assert.equal(update(home, [['ours', 'a.wav'], ['theirs', 'fake.wav']]).status, 0);
  assert.equal(taskOfClips(home).length, 2);
});

test('three clips: loudest and quietest 2 dB apart is refused', () => {
  const home = homeWith(FILES);
  const r = update(home, [['one', 'a.wav'], ['two', 'near.wav'], ['three', 'mid.wav']]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /"one" -18\.0 dB.*"three" -20\.2 dB/);
});

test('--allow-check-owner overrides the level gate', () => {
  const home = homeWith(FILES);
  assert.equal(update(home, [['ours', 'a.wav'], ['theirs', 'far.wav']], ['--allow-check-owner']).status, 0);
});

test('a single clip is never measured', () => {
  const home = homeWith(FILES);
  assert.equal(run(['tasks', 'update', 'T1', '--check-audio', '1=T1/far.wav'], home).status, 0);
});
