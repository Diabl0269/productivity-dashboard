/**
 * cli/test/check-worth-reviewer.test.js
 * AGE363: review checks the reviewer should never get are refused, each naming the fix: a statement, a per-theme
 * check (or a pair differing only by theme), a gap with no outlined still, a test run, and test evidence given
 * as the reason for no media. Real `ch` runs with every gate on; synthetic data, fake gh.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { checkWorthReviewerProblems } from '../../shared/review.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');
const P = 'T/song.agsproj';
const V = 'T/clip.mp4';
const VERIFY = 'proof scenario mixer-peak.yaml, mark 1 shows the tooltip is missing';
const full = (n = 1) => ['--check-project', `${n}=${P}`, '--check-video', `${n}=${V}`];
const PEAK = 'In the Mixer panel, is the peak field readable next to the fader?';

const ticket = (id, project, labels = [], extra = {}) => ({
  id, title: `Ticket ${id}`, checked: false, priority: 'medium', created: '2026-11-01', updated: null, project, subtasks: [],
  ...(labels.length ? { labels } : {}), ...extra,
});

function makeHome({ epicChecks = [] } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-worth-'));
  const doc = {
    version: 1,
    sections: [
      { id: 'todo', name: 'Todo', tasks: [] },
      { id: 'in-progress', name: 'In Progress', tasks: [
        ticket('FRO1', 'frontend', ['ui']),
        ticket('FRO8', 'frontend', [], { type: 'epic', checks: epicChecks }),
        ticket('FRO9', 'frontend', ['ui'], { parentId: 'FRO8' }),
      ] },
      { id: 'review', name: 'Ready for review', tasks: [] },
      { id: 'done', name: 'Done', tasks: [] },
    ],
  };
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  const ev = path.join(home, 'evidence', 'T');
  fs.mkdirSync(path.join(ev, 'song.agsproj'), { recursive: true });
  for (const f of ['clip.mp4', 'still.png', 'song.wav']) fs.writeFileSync(path.join(ev, f), 'x');
  return home;
}

const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fake-gh-'));
fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho '{"state":"OPEN","headRefName":"feat/demo-branch"}'\n`, { mode: 0o755 });
function run(args, home) {
  const env = { ...process.env, CH_HOME: home, PATH: `${bin}:${process.env.PATH}` };
  delete env.CH_NO_CHECK_PROJECT_GATE; // every gate on: this is what sessions get
  env.CH_NO_CLIP_VERDICT_GATE = '1'; // except the clip verdict, which has its own test (clip-verdict.test.js)
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env, encoding: 'utf8' });
  return { stderr: r.stderr || '', status: r.status ?? 2 };
}
const checksOf = (home, id) => {
  for (const s of JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections) {
    const t = s.tasks.find(x => x.id === id);
    if (t) return t.checks || [];
  }
  return [];
};
const openEpicCheck = text => ({ text: `FRO7: ${text}`, checked: false });

const THEME_PAIR = [
  'In the Mixer panel, is the peak field readable in the Obsidian theme?',
  'In the Mixer panel, is the peak field readable in the Daylight theme?',
];
const TABLE = [
  { note: 'a theme list', id: 'FRO1',
    args: ['--check', 'In the Mixer panel, is the peak field readable in each theme (Obsidian, Daylight, Neon, Warm)?', ...full()],
    refused: /proves every theme itself/ },
  { note: 'a per-theme pair, both new', id: 'FRO1',
    args: ['--check', THEME_PAIR[0], '--check', THEME_PAIR[1], ...full(1), ...full(2)], refused: /proves every theme itself/ },
  { note: 'a per-theme pair, one already open on the epic', id: 'FRO9', epicChecks: [openEpicCheck(THEME_PAIR[0])],
    args: ['--check', THEME_PAIR[1], ...full()], refused: /proves every theme itself/ },
  { note: 'a gap with a video but no outlined still', id: 'FRO1',
    args: ['--check', 'In the Mixer panel, is the gap between the selection ring and the fader even?', ...full()],
    refused: /--check-image 1=<a still with the elements to compare outlined>/ },
  { note: 'running tests', id: 'FRO1',
    args: ['--check', 'Run the unit tests FXModuleCVJack.ParksWhenUnplugged in the Synth editor', ...full()], refused: /running tests is yours/ },
  { note: 'no-video reason: until then the tests prove it', id: 'FRO1',
    args: ['--check', PEAK, '--check-project', `1=${P}`, '--check-no-video', '1=until then the tests prove it'], refused: /a test is never why a check has no media/ },
  { note: 'no-video reason: unit tests cover this', id: 'FRO1',
    args: ['--check', PEAK, '--check-project', `1=${P}`, '--check-no-video', '1=unit tests cover this'], refused: /a test is never why a check has no media/ },
  { note: 'a statement, verified', id: 'FRO1',
    args: ['--check', 'In the Synth editor, hovering the Width knob: no tooltip appears', ...full(), '--check-verify', `1=${VERIFY}`],
    refused: /a statement is not a check[\s\S]*--tests/ },
  // Accepted shapes.
  { note: 'a taste question with a clip and project', id: 'FRO1', args: ['--check', PEAK, ...full()] },
  { note: 'a gap check with an outlined still', id: 'FRO1',
    args: ['--check', 'In the Mixer panel, is the gap between the selection ring and the fader even?', ...full(), '--check-image', '1=T/still.png'] },
  { note: 'a listen check with audio', id: 'FRO1',
    args: ['--check', 'In the Synth editor, play ours. Listen for the tail fading out after the second note', '--check-project', `1=${P}`, '--check-audio', '1=ours=T/song.wav', '--check-no-ref', '1=an invented sound'] },
];
for (const row of TABLE) {
  test(`worth the reviewer: ${row.note}`, () => {
    const home = makeHome({ epicChecks: row.epicChecks });
    const r = run(['tasks', 'review', row.id, '--shipped', 's', ...row.args], home);
    if (row.refused) {
      assert.notEqual(r.status, 0, 'refused');
      assert.match(r.stderr, row.refused);
      assert.equal(checksOf(home, row.id).length, 0, 'nothing written');
      return;
    }
    assert.equal(r.status, 0, r.stderr);
    assert.equal(checksOf(home, row.id).length, 1);
  });
}

test('worth the reviewer: --allow-check-owner overrides', () => {
  const home = makeHome();
  const r = run(['tasks', 'review', 'FRO1', '--shipped', 's', '--check', 'Run the unit tests in the Synth editor', ...full(), '--check-verify', `1=${VERIFY}`, '--allow-check-owner'], home);
  assert.doesNotMatch(r.stderr, /not worth the reviewer/);
});

test('worth the reviewer: update --add-check refuses a per-theme statement', () => {
  const home = makeHome();
  const r = run(['tasks', 'update', 'FRO1', '--add-check', 'The Mixer panel peak field is readable in each theme'], home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /proves every theme itself/);
  assert.equal(checksOf(home, 'FRO1').length, 0);
  assert.equal(run(['tasks', 'update', 'FRO1', '--add-check', PEAK], home).status, 0);
});

test('worth the reviewer (pure): ordinary words are not refused', () => {
  const ok = text => assert.deepEqual(checkWorthReviewerProblems([{ text: `${text}?`, image: 'a.png' }]), [], text);
  for (const t of ['Run your finger along the strip: does it feel smooth', 'Press Run in the Synth editor: does the tail fade',
    'In the Synth editor, is the preset name e.g. Reverb.Mix readable', 'Is the file node.js icon readable in the browser panel',
    'Does a warm pad sound rich in the Synth editor', 'Is version 1.2.3 shown in the About box']) ok(t);
  assert.deepEqual(checkWorthReviewerProblems([{ text: 'FRO12: Is the peak field readable?' }]), []);
  assert.deepEqual(checkWorthReviewerProblems([{ text: 'Open the Mixer. Listen for the tail', audio: 'a.wav' }]), []);
  assert.deepEqual(checkWorthReviewerProblems([{ text: 'Open the Mixer panel and compare', taste: true }]), []);
  assert.deepEqual(checkWorthReviewerProblems([{ text: 'Try on branch x: open the Mixer panel', heldPr: { pr: 'p' } }]), []);
});

test('worth the reviewer (pure): fixtures skips rule 1 only', () => {
  const statement = [{ text: 'The tooltip is gone' }];
  assert.equal(checkWorthReviewerProblems(statement).length, 1);
  assert.deepEqual(checkWorthReviewerProblems(statement, { fixtures: true }), []);
  assert.equal(checkWorthReviewerProblems([{ text: 'Run the tests?' }], { fixtures: true }).length, 1);
  assert.equal(checkWorthReviewerProblems([{ text: 'Is it readable in all four themes?' }], { fixtures: true }).length, 1);
  assert.match(checkWorthReviewerProblems([{ text: 'Is the padding even?' }], { fixtures: true })[0], /^check 1 \("Is the padding even\?"\): /);
});

test('an epic copy of the same check (id prefix) is not a per-theme pair, a theme twin is', () => {
  const q = 'In the Mixer panel, is the peak field readable?';
  assert.deepEqual(checkWorthReviewerProblems([{ text: q }], { existing: [{ text: `AGE9: ${q}` }] }), []);
  assert.deepEqual(checkWorthReviewerProblems([{ text: q }, { text: q.replace('?', ' ') + '?' }]), []);
  const twin = checkWorthReviewerProblems([{ text: 'In the Mixer panel, is the peak field readable in the Neon theme?' }],
    { existing: [{ text: 'AGE9: In the Mixer panel, is the peak field readable in the Warm theme?' }] });
  assert.match(twin.join('\n'), /at most one check, in one theme/);
});
