/**
 * cli/test/turnkey-check.test.js
 * FRO2246 (kind check-tal-should-not-get): the ONE guard for "every check Tal gets is turnkey". A table of every
 * check shape from the nine source notes (FRO1258#1, FRO359#1, FRO699#1, FRO700#1, BAC35#5, FRO2170#4, BAC114#1,
 * FRO1594#10, WEB5#5) plus the seven request items goes through the real `ch tasks review` with every gate on.
 * Each shape is either refused (naming the fix) or lands carrying a project, a clip or still, a board link when it
 * names a board, and a verify record unless it is Tal's taste question. Synthetic data, fake gh.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { turnkeyCheckProblems, isTalOnlyCheck, missingScriptPaths } from '../../shared/turnkey-check.js';
import { checkOwnerProblem, DESIGN_BOARD_RE, soundCheckNamesClipsProblem, splitLabelledAudio } from '../../shared/review.js';
import { loadTasksJson, serializeTasksJson } from '../../dashboard/js/tasks-json.js';
import { pickReviewApp } from '../lib/evidence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');
const PR = 'https://github.com/example/demo/pull/7';
const BOARD = 'https://claude.ai/artifact/abc123';
const STEPS = 'Open project, in the Mixer panel press Play on the Reverb card: the tail fades out in about 2 s';

const ticket = (id, project, labels = [], extra = {}) => ({
  id, title: `Ticket ${id}`, checked: false, priority: 'medium', created: '2026-11-01', updated: null, project, subtasks: [],
  ...(labels.length ? { labels } : {}), ...extra,
});

function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-turnkey-'));
  const held = { links: [{ url: PR, label: 'PR #7' }] };
  const doc = {
    version: 1,
    sections: [
      { id: 'todo', name: 'Todo', tasks: [] },
      { id: 'in-progress', name: 'In Progress', tasks: [
        ticket('FRO1', 'frontend', ['ui']),
        ticket('FRO2', 'frontend', ['ai']),
        ticket('FRO3', 'frontend', ['ui'], held),
        ticket('FRO4', 'frontend', ['design', 'ui']),
        ticket('BAC1', 'backend', ['ai']),
        ticket('WEB1', 'website', [], held),
      ] },
      { id: 'review', name: 'Ready for review', tasks: [] },
      { id: 'done', name: 'Done', tasks: [] },
    ],
  };
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  const ev = path.join(home, 'evidence', 'T');
  fs.mkdirSync(path.join(ev, 'song.agsproj'), { recursive: true });
  for (const f of ['clip.mp4', 'clip2.mp4', 'still.png', 'song.wav', 'real.wav']) fs.writeFileSync(path.join(ev, f), 'x');
  return home;
}

function fakeGh() {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fake-gh-'));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho '{"state":"OPEN","headRefName":"feat/demo-branch"}'\n`, { mode: 0o755 });
  return bin;
}

function makeApp(dir, rel) {
  const app = path.join(dir, rel);
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'MacOS', 'x'), 'x');
  return app;
}

const GH = fakeGh();
function run(args, home) {
  const env = { ...process.env, CH_HOME: home, PATH: `${GH}:${process.env.PATH}` };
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

const P = 'T/song.agsproj';
const V = 'T/clip.mp4';
const VERIFY = 'proof scenario mixer-reverb.yaml, mark 1 shows the tail';
const full = (n = 1) => ['--check-project', `${n}=${P}`, '--check-video', `${n}=${V}`];

// Every shape from the nine notes and the seven items. `refused`: the review fails and stderr names the fix.
const TABLE = [
  { note: 'FRO1258#1 AI song with no project (worded without "ask the AI")', id: 'FRO2',
    args: ['--check', 'Is the dubstep song punchy enough in the Mixer panel?', '--check-no-project', '1=made in chat, not saved', '--check-video', `1=${V}`],
    refused: /AI ticket's check carries what the AI made/ },
  { note: 'BAC35#5 an eval run handed to Tal', id: 'BAC1',
    args: ['--check', 'Run the eval and listen to the techno song', '--check-audio', '1=techno=T/song.wav'], refused: /run it yourself/ },
  { note: 'BAC114#1 an API check with nothing the AI made', id: 'BAC1',
    args: ['--check', 'Ask the AI for a techno groove on the dev API', '--check-no-video', '1=API answer, a song file'],
    refused: /create the project with the AI yourself/ },
  { note: 'FRO699#1 a before/after check', id: 'FRO1',
    args: ['--check', 'In the Mixer panel, compare with the old reverb: the tail is longer now', ...full()], refused: /only the finished state/ },
  { note: 'FRO699#1 "previously" wording', id: 'FRO1',
    args: ['--check', 'In the Mixer panel the Reverb card previously cut the tail; is it smooth now?', ...full()], refused: /only the finished state/ },
  { note: 'FRO700#1 a bare "Try on branch"', id: 'FRO1',
    args: ['--check', 'Try on branch fro700-reverb, then say merge or not', ...full()], refused: /exact steps/ },
  { note: 'FRO1594#10 "what story board?": a board with no link', id: 'FRO1',
    args: ['--check', 'In the story board, is the Mixer layout calm in the Obsidian theme?', ...full()], refused: /names a design board/ },
  { note: 'FRO359#1 Open project on an unmerged branch with no build of it', id: 'FRO3',
    args: ['--check', 'Is the Reverb card tail calm in the Mixer panel?', ...full(), '--held-pr', 'real-Mac look', '--try-steps', STEPS],
    refused: /no build of branch feat\/demo-branch is registered/ },
  { note: 'WEB5#5 a launch script path that is not there', id: 'WEB1',
    args: ['--check', 'Is the pricing card calm on the account page?', '--check-image', '1=T/still.png', '--held-pr', 'live deploy held',
      '--try-steps', 'Site started with `~/no-such-dir-fro2246/scripts/launch-web-branch.sh feat/x`, open http://localhost:4321/account: the card shows the price'],
    refused: /script paths do not exist: ~\/no-such-dir-fro2246\/scripts\/launch-web-branch\.sh/ },
  { note: 'item 6: a check with no clip or still', id: 'FRO1',
    args: ['--check', 'Is the Reverb card calm in the Mixer panel?', '--check-project', `1=${P}`], refused: /no clip or still/ },
  { note: 'item 6: "nothing to see" on a ui ticket', id: 'FRO1',
    args: ['--check', 'Is the Reverb card calm in the Mixer panel?', '--check-project', `1=${P}`, '--check-no-video', '1=nothing to see'],
    refused: /not a reason on a ui, website or AI ticket/ },
  { note: 'item 7: a step Claude can run, not tried', id: 'FRO1',
    args: ['--check', 'In the Mixer panel press Play on the Reverb card: does the tail fade in 2 s? Say yes or no', ...full()], refused: /try this one yourself/ },
  // Accepted shapes: each must land turnkey.
  { note: 'FRO1258#1 done right: the AI-made project and its clip', id: 'FRO2',
    args: ['--check', 'Is the dubstep song the AI made punchy enough in the Mixer panel?', ...full()] },
  { note: 'FRO2170#4: a ticket id in the text (the Plan page makes it a button)', id: 'FRO1',
    args: ['--check', 'Is the FRO2170 card calm in the Mixer panel in the Obsidian theme?', ...full()] },
  { note: 'FRO1594#10 done right: the board linked on the check', id: 'FRO1',
    args: ['--check', 'In the story board, is the Mixer layout calm in the Obsidian theme?', ...full(), '--check-link', `1=${BOARD}`] },
  { note: 'item 4: a design ticket fills the board link from --design-link', id: 'FRO4',
    args: ['--check', 'In the design board, is round 2 calmer than round 1?', ...full(), '--design-link', BOARD] },
  { note: 'item 7: a step Claude ran, with its verify note', id: 'FRO1',
    args: ['--check', 'In the Mixer panel, does the tail fade in 2 s after you press Play on the Reverb card?', ...full(), '--check-verify', `1=${VERIFY}`] },
  { note: 'item 6: a still is evidence too', id: 'FRO1',
    args: ['--check', 'Is the Reverb card calm in the Mixer panel?', '--check-project', `1=${P}`, '--check-image', '1=T/still.png'] },
  { note: 'item 3: an A/B with both sides attached may compare', id: 'FRO1',
    args: ['--check', 'In the Mixer panel, compare with the old reverb: listen for the tail: is the new one smoother?', '--check-project', `1=${P}`,
      '--check-video', `1=${V}`, '--check-audio', '1=new one=T/song.wav', '--check-audio', '1=old reverb=T/real.wav'] },
];

for (const row of TABLE) {
  test(`turnkey: ${row.note}`, () => {
    const home = makeHome();
    const r = run(['tasks', 'review', row.id, '--shipped', 'shipped it', ...row.args], home);
    if (row.refused) {
      assert.notEqual(r.status, 0, `should be refused: ${row.note}`);
      assert.match(r.stderr, row.refused);
      assert.equal(checksOf(home, row.id).length, 0, 'nothing written');
      return;
    }
    assert.equal(r.status, 0, r.stderr);
    const checks = checksOf(home, row.id);
    assert.ok(checks.length >= 1);
    for (const c of checks) {
      assert.ok(c.project, `project on "${c.text}"`);
      assert.ok(c.video || c.image || c.audio, `clip or still on "${c.text}"`);
      if (DESIGN_BOARD_RE.test(c.text)) assert.equal(c.link?.url, BOARD, `board link on "${c.text}"`);
      assert.ok(c.agentVerified || isTalOnlyCheck(c), `tried by the session or Tal's taste: "${c.text}"`);
    }
  });
}

test('turnkey: FRO359#1 done right: --build-app stores the branch build and registers it', () => {
  const home = makeHome();
  const app = makeApp(fs.mkdtempSync(path.join(os.tmpdir(), 'ch-apps-')), 'wt/Agent Synth.app');
  const r = run(['tasks', 'review', 'FRO3', '--shipped', 's', '--check', 'Is the Reverb card tail calm in the Mixer panel?', ...full(),
    '--held-pr', 'real-Mac look', '--try-steps', STEPS, '--build-app', app], home);
  assert.equal(r.status, 0, r.stderr);
  const checks = checksOf(home, 'FRO3');
  assert.ok(checks.length >= 2, 'the check and its Try on branch check');
  for (const c of checks) assert.equal(c.heldPr?.buildApp, app);
  const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8'));
  assert.deepEqual(cfg.reviewProjectApps, [app]);
  // Open project then opens exactly that build for the branch, even though its path does not name the branch.
  assert.equal(pickReviewApp(cfg.reviewProjectApps, 'feat/demo-branch', app).app, app);
  // A missing build is shown plainly, never replaced by main's newest build.
  assert.deepEqual(pickReviewApp(cfg.reviewProjectApps, 'feat/other'), { app: null, builtAt: null, branchMissing: 'feat/other' });
});

test('turnkey: --build-app must be an existing .app and goes with --held-pr', () => {
  const home = makeHome();
  let r = run(['tasks', 'review', 'FRO3', '--shipped', 's', '--check', 'Is the Reverb card tail calm in the Mixer panel?', ...full(),
    '--held-pr', 'why', '--try-steps', STEPS, '--build-app', '/no/such/Agent Synth.app'], home);
  assert.match(r.stderr, /--build-app must be an existing \.app bundle/);
  r = run(['tasks', 'review', 'FRO1', '--shipped', 's', '--check', 'Is the Reverb card calm in the Mixer panel?', ...full(), '--build-app', '/x.app'], home);
  assert.match(r.stderr, /--build-app goes with --held-pr/);
});

test('turnkey rules (pure): taste questions need no verify; ids, A/B and boards', () => {
  assert.equal(isTalOnlyCheck({ text: 'Is the knob calm in the Obsidian theme?' }), true);
  assert.equal(isTalOnlyCheck({ text: 'needs-tal: taste: caption colour' }), true);
  assert.equal(isTalOnlyCheck({ text: 'Press Play: the meter moves', audio: 'a.wav' }), true);
  assert.equal(isTalOnlyCheck({ text: 'Press Play: the meter moves' }), false);
  assert.deepEqual(turnkeyCheckProblems([{ text: 'Is it calm?', video: 'a.mp4' }], { labels: ['ui'] }), []);
  assert.equal(turnkeyCheckProblems([{ text: 'Is it calm?', noVideo: 'reads a number in the log' }], { labels: [], project: 'backend' }).length, 0);
  assert.equal(turnkeyCheckProblems([{ text: 'Is it calm?', noVideo: 'no visible change' }], { labels: ['ui'] }).length, 1);
  assert.equal(turnkeyCheckProblems([{ text: 'Is it calm?', noVideo: 'no visible change' }], { labels: ['ui', 'no-ui'], project: 'frontend' }).length, 0);
  // Ordinary words stay allowed: the app's canvas, a sound design, "before the next note".
  for (const ok of ['Drag a cable on the canvas: is the curve calm?', 'Is the sound design of the pad warm?', 'Does the tail fade before the next note?']) {
    assert.equal(checkOwnerProblem(ok, { video: 'a.mp4' }), null, ok);
  }
  const exists = p => p === '/home/u/suite/scripts/launch-web-branch.sh';
  assert.deepEqual(missingScriptPaths('run `scripts/launch-web-branch.sh x`', { exists, home: '/home/u', roots: ['/home/u/suite'] }), []);
  assert.deepEqual(missingScriptPaths('run `scripts/gone.sh`', { exists, roots: ['/home/u/suite'] }), ['scripts/gone.sh']);
  assert.deepEqual(missingScriptPaths('run `scripts/gone.sh`', { exists }), [], 'relative paths are only checked when scriptRoots is set');
  assert.deepEqual(missingScriptPaths('`~/suite/scripts/launch-web-branch.sh`', { exists, home: '/home/u' }), []);
});

// FRO2437: a feature-branch localhost port, and an eval run link with no meaning, are refused.
test('turnkey rules (pure): localhost ports and eval run links', () => {
  const base = { video: 'a.mp4', agentVerified: { result: 'pass', note: 'ran it, the page loads' } };
  const probs = (text, extra = {}, ctx = {}) => turnkeyCheckProblems([{ ...base, text, ...extra }], { labels: [], project: 'backend', ...ctx });
  assert.deepEqual(probs('Open http://localhost:3100/ai-evals/ : is the page calm?'), [], 'always-on 3100 passes');
  assert.deepEqual(probs('No server mentioned here: is the page calm?'), [], 'no localhost is unaffected');
  assert.match(probs('Open http://localhost:3101/ : is the page calm?')[0], /dies with the branch's server/);
  assert.match(probs('Open http://127.0.0.1:3101/ : is the page calm?')[0], /dies with the branch's server/);
  assert.deepEqual(probs('Open http://localhost:3101/ : is the page calm?', { heldPr: { pr: 'x' } }, { trySteps: 'Start it:\n```\nnode server.js --port 3101\n```\nthen open it' }), [], 'held PR with a fenced command');
  assert.equal(probs('Open http://localhost:3101/ : is the page calm?', { heldPr: { pr: 'x' } }, { trySteps: 'Start it with node server.js --port 3101 and open it' }).length, 1, 'held PR without a fence');
  assert.equal(probs('Open http://localhost:3101/ : is the page calm?', {}, { trySteps: '```\nnode s.js\n```' }).length, 1, 'a fence without a held PR');
  assert.deepEqual(probs('Open http://localhost:4000/ : is it calm?', {}, { alwaysOnPorts: [4000] }), [], 'configured always-on port');
  const link = 'http://localhost:3100/ai-evals/#run=2026-11-28-x';
  assert.match(probs(`See ${link} for the run.`)[0], /eval run link alone says nothing/);
  assert.match(probs(`Run ${link} drew the curve in 18 of 18 chats.`)[0], /eval run link alone/, 'counts but no decision');
  assert.match(probs(`Run ${link} looks fine. Tal ships it.`)[0], /eval run link alone/, 'decision but no counts');
  assert.deepEqual(probs(`New prompt draws the curve in 18 of 18 chats, old in 9 and 12 of 18 (${link}). Tal decides whether to ship the new prompt.`), []);
  assert.deepEqual(probs(`New prompt draws the curve in 18 of 18 chats (${link}): keep it?`), []);
});

// BAC204: a listening check names every clip it plays and has the real thing to compare with.
const OWL = 'Listen for the hoot: is ours as round as the real tawny owl?';
const OURS = ['--check-audio', '1=ours=T/song.wav'];
const REAL = ['--check-audio', '1=real tawny owl=T/real.wav'];
const owlCheck = (text, ...extra) => ['--check', text, '--check-project', `1=${P}`, ...extra];
const CLIP_TABLE = [
  { note: 'one unlabelled clip', args: owlCheck(OWL, '--check-audio', '1=T/song.wav'), refused: /has no label[\s\S]*--check-audio N=ours=<wav>/ },
  { note: 'options C, D, E with one clip', args: owlCheck('Listen for the tail of ours: which of C, D, E is closest?', ...OURS, '--check-no-ref', '1=made up options'),
    refused: /lists options C, D, E but only 1 labelled clip/ },
  { note: 'labels missing from the text', args: owlCheck('Listen for the hoot: is it round?', ...OURS, ...REAL), refused: /never names the clip "ours"[\s\S]*"real tawny owl"/ },
  { note: 'one labelled clip, no reference, no reason', args: owlCheck('Listen for the hoot: is ours round?', ...OURS), refused: /fewer than two labelled clips/ },
  { note: 'ours and the real one, labelled and named', args: owlCheck(OWL, ...OURS, ...REAL), clips: ['ours', 'real tawny owl'] },
  { note: 'one labelled clip with a no-reference reason', args: owlCheck('Listen for the hoot: is ours round?', ...OURS, '--check-no-ref', '1=an invented creature'), clips: ['ours'] },
];
for (const row of CLIP_TABLE) {
  test(`named clips: ${row.note}`, () => {
    const home = makeHome();
    const r = run(['tasks', 'review', 'FRO1', '--shipped', 's', ...row.args], home);
    if (row.refused) {
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, row.refused);
      assert.equal(checksOf(home, 'FRO1').length, 0, 'nothing written');
      return;
    }
    assert.equal(r.status, 0, r.stderr);
    const [c] = checksOf(home, 'FRO1');
    assert.deepEqual(c.clips.map(x => x.label), row.clips);
    assert.equal(c.audio, 'T/song.wav', 'audio stays the first clip');
  });
}

test('named clips: they reach the epic card, survive a dashboard save, and update replaces them', () => {
  const home = makeHome();
  const file = path.join(home, 'tasks.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const todo = doc.sections.find(s => s.id === 'in-progress').tasks;
  todo.push(ticket('FRO9', 'frontend', [], { type: 'epic', subtasks: [] }), ticket('FRO10', 'frontend', [], { parentId: 'FRO9' }), ticket('FRO11', 'frontend', [], { parentId: 'FRO9' }));
  fs.writeFileSync(file, JSON.stringify(doc));
  let r = run(['tasks', 'review', 'FRO10', '--shipped', 's', ...owlCheck(OWL, ...OURS, ...REAL)], home);
  assert.equal(r.status, 0, r.stderr);
  const want = [{ label: 'ours', audio: 'T/song.wav' }, { label: 'real tawny owl', audio: 'T/real.wav' }];
  const epicCheck = () => checksOf(home, 'FRO9').find(c => c.text === `FRO10: ${OWL}`);
  assert.deepEqual(epicCheck()?.clips, want);

  const mem = loadTasksJson(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, serializeTasksJson(mem.sections, mem.tasks));
  assert.deepEqual(epicCheck().clips, want);

  r = run(['tasks', 'update', 'FRO9', '--check-audio', '1=real=T/real.wav', '--check-audio', '1=ours=T/song.wav', '--check-no-ref', '1=kept for the record'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(epicCheck().clips.map(c => c.label), ['real', 'ours']);
  assert.equal(epicCheck().audio, 'T/real.wav');
  assert.equal(epicCheck().noRef, 'kept for the record');
  const again = loadTasksJson(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, serializeTasksJson(again.sections, again.tasks));
  assert.equal(epicCheck().noRef, 'kept for the record');
  r = run(['tasks', 'update', 'FRO9', '--check-audio', '1=T/song.wav'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(epicCheck().clips, undefined, 'a bare path drops the stale clips');
});

test('named clips (pure): the split rule and option letters', () => {
  assert.deepEqual(splitLabelledAudio('real tawny owl=T/real.wav'), { label: 'real tawny owl', audio: 'T/real.wav' });
  assert.deepEqual(splitLabelledAudio('T/a=b.wav'), { audio: 'T/a=b.wav' });
  const two = [{ label: 'ours', audio: 'a.wav' }, { label: 'real', audio: 'b.wav' }];
  const p = text => soundCheckNamesClipsProblem([{ text, clips: two, audio: 'a.wav' }]);
  assert.equal(p('A owl: is ours or the real one rounder in FRO12?'), null);
  assert.match(p('ours vs real: A/B/C?'), /lists options A, B, C/);
  assert.match(p('ours vs real: pick A, B, or C'), /lists options A, B, C/);
  assert.equal(p('ours vs real: A or B?'), null);
  assert.match(soundCheckNamesClipsProblem([{ text: 'yours and real', clips: two }]), /never names the clip "ours"/);
  assert.equal(soundCheckNamesClipsProblem([{ text: 'no sound here' }]), null);
});

test('BAC204: two labelled clips are two attachments, so "ours then the real reference" lands', () => {
  const home = makeHome();
  fs.writeFileSync(path.join(home, 'evidence', 'T', 'real.wav'), 'x');
  const r = run(['tasks', 'review', 'BAC1', '--shipped', 'x',
    '--check', 'On the Owl track, listen for the hoot: ours then the reference, real owl. Is ours close?',
    '--check-audio', '1=ours=T/song.wav', '--check-audio', '1=real owl=T/real.wav', '--check-project', `1=${P}`], home);
  assert.equal(r.status, 0, r.stderr);
});

// FRO3104: a check about motion carries its own clip; a reason that points at another clip is no reason.
test('turnkey rules (pure): motion needs a clip, another clip is not a reason', () => {
  const ui = { labels: ['ui'] };
  const probs = (c, ctx = ui) => turnkeyCheckProblems([{ agentVerified: { result: 'pass', note: 'ran it' }, ...c }], ctx);
  const demo = 'Press Play and watch the Talk card: does the morph cursor glide between the vowel dots, and the response curve move, smoothly enough for the short?';
  assert.match(probs({ text: demo, noVideo: 'The short 16 re-capture made with this build is the video' })[0], /points at another clip/);
  for (const text of [demo, 'The card slides open', 'Does the panel move left?', 'The list grows as you type',
    'Is the dot stepping between slots?', 'Does the marker step through the slots?', 'The hint fades away', 'Watch the cursor move between the dots: is it calm?', 'Is the fade on the hint calm?', 'Does the hint fade out?', 'Do the panels cross-fade?', 'Does the card grow as you type?', 'Is the ring animation calm?']) {
    assert.match(probs({ text, noVideo: 'reads a number in the log' })[0], /about motion/, text);
    assert.match(probs({ text, image: 'a.png' })[0], /about motion/, text);
    assert.deepEqual(probs({ text, video: 'a.mp4' }), [], text);
  }
  for (const text of ['Is Move to folder in the menu clear?', 'Is step 2 of the guide clear?', 'Are the 16 steps readable?',
    'Is the drum step lit?', 'Is the slider readable?', 'Is the Glide knob readable?', "Is the 'Slides' tab clear?",
    'Move the fader: is the readout clear?', 'Is the item that removes a track clear?',
    'Does the fade handle read clearly?', 'Shrink the window: is everything readable?', 'Does the readout stay readable while you move the fader?']) {
    assert.deepEqual(probs({ text, image: 'a.png' }), [], text);
  }
  assert.deepEqual(probs({ text: 'Does the pitch glide smoothly?', audio: 'a.wav' }), [], 'a sound check');
  assert.deepEqual(probs({ text: demo, image: 'a.png' }, { labels: [], project: 'backend' }), [], 'not a visual ticket');
  for (const noVideo of ["see the short's clip", "the other check's video", 'The re-capture is the video',
    'same clip as check 1', "FRO1's clip", 'the short 16 video shows it']) {
    assert.match(probs({ text: 'Is the count right?', noVideo }, { labels: [], project: 'backend' })[0], /points at another clip/, noVideo);
  }
  for (const noVideo of ['the clip would not record', 'nothing to see in a video', 'a number, still image of the page', 'the clip name is in the log',
    'the same as the clip would not record', 'see the log: a number, not a clip', 'the number is the clip\'s length']) {
    assert.deepEqual(probs({ text: 'Is the count right?', noVideo }, { labels: [], project: 'backend' }), [], noVideo);
  }
});
