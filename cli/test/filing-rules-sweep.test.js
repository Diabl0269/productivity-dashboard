/**
 * cli/test/filing-rules-sweep.test.js (FRO2829, kind check-tal-should-not-get): checks filed before a rule existed
 * are held to it too. One test walks every open stored check through every filing rule `ch tasks review` applies
 * (shared/open-check-sweep.js); a drift test fails when the review gate calls a check rule the sweep lacks; and
 * real `ch` runs show the review of a card refuses its stale checks and `checks --turnkey` lists them.
 * Synthetic data only; the cases are the shapes that reached Tal on 2026-12-13.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { FILING_RULES, checkFilingProblems, openCheckFilingProblems } from '../../shared/open-check-sweep.js';
import { NOTHING_TO_SEE_RE } from '../../shared/turnkey-check.js';
import { listenCheckProblem, checkOwnerProblem } from '../../shared/review.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');
const VERIFIED = { at: '2026-12-01T00:00:00Z', by: 'agent', result: 'pass', note: 'proof scenario mixer-peak.yaml mark 1' };
const GOOD = { text: 'In the Mixer panel, is the peak field readable next to the fader?', checked: false, project: 'T/song.agsproj', video: 'T/clip.mp4' };

// Each old check that reached Tal, as it was stored, and the rule that now catches it.
const STALE = [
  { note: 'no project and no reason (FRO1921)', check: { text: 'In the Drum machine, is the swing feel even across the bar?', checked: false, video: 'T/clip.mp4' },
    caught: /neither a project nor a reason/ },
  { note: '"run the ... test" (FRO2449)', check: { text: 'Run the drum test and the 2 next checks: do the pads light?', checked: false, project: 'T/song.agsproj', video: 'T/clip.mp4' },
    caught: /run|test/i },
  { note: '"should sound the same" (FRO2579)', check: { text: 'Listen for the growl: ours and the stand-in should sound the same?', checked: false, project: 'T/song.agsproj', audio: 'T/song.wav', clips: [{ label: 'ours', audio: 'T/song.wav' }, { label: 'stand-in', audio: 'T/song.wav' }] },
    caught: /"no difference" is a measurement/ },
  { note: '"sounds almost the same" (FRO2703)', check: { text: 'On the ADSR card, does the release sound almost the same?', checked: false, project: 'T/song.agsproj', audio: 'T/song.wav', noRef: 'one take' },
    caught: /"no difference" is a measurement/ },
  { note: 'no-video reason "nothing in the app to see" on a frontend ticket', check: { text: 'In the Mixer panel, is the peak field readable?', checked: false, project: 'T/song.agsproj', noVideo: 'nothing in the app to see' },
    caught: /is not a reason on a ui, website or AI ticket/ },
  { note: 'a statement the session could verify', check: { text: 'In the Mixer panel the peak field shows -3 dB', checked: false, project: 'T/song.agsproj', video: 'T/clip.mp4', agentVerified: VERIFIED },
    caught: /a statement is not a check/ },
];

test('the rules catch each stale shape, and a good check passes', () => {
  const ctx = { labels: ['ui'], project: 'frontend' };
  assert.deepEqual(checkFilingProblems(GOOD, ctx), []);
  for (const row of STALE) {
    const problems = checkFilingProblems(row.check, ctx);
    assert.ok(problems.some(p => row.caught.test(p)), `${row.note}: ${JSON.stringify(problems)}`);
  }
});

test('a check filed past a rule on purpose (ruleOverride) is not flagged again', () => {
  assert.deepEqual(checkFilingProblems({ ...STALE[0].check, ruleOverride: 'filed with --force: tracker page, no synth project' }, { project: 'frontend' }), []);
});

test('"nothing in the app to see" and "the two should sound the same" are no longer accepted', () => {
  for (const t of ['nothing in the app to see', 'nothing here to look at', 'nothing on the screen']) assert.ok(NOTHING_TO_SEE_RE.test(t), t);
  assert.ok(!NOTHING_TO_SEE_RE.test('a log line, no screen involved'));
  for (const t of ['Listen for the tail: the two should sound the same', 'Both sound the same?', 'no audible difference between the takes?']) {
    assert.match(listenCheckProblem({ text: t, audio: 'a.wav' }) || '', /measurement/, t);
    assert.match(checkOwnerProblem(t, { audio: 'a.wav', project: 'p' }) || '', /measurement/, t);
  }
  assert.equal(listenCheckProblem({ text: 'Listen for the tail: ours fades out, the reference cuts off', audio: 'a.wav' }), null);
});

test('drift guard: every check rule the review gate calls is in the sweep', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../commands/tasks.js'), 'utf8');
  const called = new Set([...src.matchAll(/\b((?:check|soundCheck|listenCheck|turnkeyCheck)\w*Problems?)\(/g)].map(m => m[1]));
  // Run inside another rule, or need the disk, and are covered there.
  const inside = {
    soundCheckNoProjectProblem: 'inside checkProjectGateProblem',
    soundCheckNeedsProjectProblem: 'inside checkProjectGateProblem',
    turnkeyCheckProblems: 'turnkeyCheckProblem wraps it',
    checkEvidenceErrors: 'schema, not a filing rule',
    checkFilingProblems: 'the sweep itself (marks which new checks were filed past a rule)',
  };
  const names = new Set(FILING_RULES.map(r => r.name));
  const missing = [...called].filter(n => !names.has(n) && !inside[n]);
  assert.deepEqual(missing, [], 'add these to FILING_RULES in shared/open-check-sweep.js so old checks meet them too');
});

// Real `ch` runs: the review of a card holds its stale checks back from Tal.
const ticket = (id, extra = {}) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', created: '2026-11-01', updated: null, project: 'frontend', subtasks: [], ...extra });
function makeHome(epicChecks) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-sweep-'));
  const doc = { version: 1, sections: [
    { id: 'todo', name: 'Todo', tasks: [] },
    { id: 'in-progress', name: 'In Progress', tasks: [
      ticket('FRO8', { type: 'epic', labels: ['ui'], checks: epicChecks }),
      ticket('FRO9', { parentId: 'FRO8', labels: ['ui'] }),
      ticket('FRO10', { parentId: 'FRO8', labels: ['ui'] }),
    ] },
    { id: 'review', name: 'Ready for review', tasks: [] },
    { id: 'done', name: 'Done', tasks: [] },
  ] };
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  const ev = path.join(home, 'evidence', 'T');
  fs.mkdirSync(path.join(ev, 'song.agsproj'), { recursive: true });
  for (const f of ['clip.mp4', 'song.wav']) fs.writeFileSync(path.join(ev, f), 'x');
  return home;
}
const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fake-gh-'));
fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho \'{"state":"MERGED"}\'\n', { mode: 0o755 });
function run(args, home) {
  const env = { ...process.env, CH_HOME: home, PATH: `${bin}:${process.env.PATH}` };
  delete env.CH_NO_CHECK_PROJECT_GATE;
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env, encoding: 'utf8' });
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? 2 };
}
const docOf = home => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'));
const taskOf = (home, id) => docOf(home).sections.flatMap(s => s.tasks).find(t => t.id === id);
const REVIEW = ['--shipped', 's', '--check', GOOD.text, '--check-project', '1=T/song.agsproj', '--check-video', '1=T/clip.mp4',
  '--tests', 'Motion: n/a: static', '--tests', 'Keyboard: n/a: none', '--tests', 'Siblings: n/a: none'];
const staleEpicCheck = { ...STALE[0].check, text: `FRO7: ${STALE[0].check.text}` };

test('ch tasks review refuses while the card holds a stale check, naming it and the fix; nothing is written', () => {
  const home = makeHome([staleEpicCheck]);
  const r = run(['tasks', 'review', 'FRO9', ...REVIEW], home);
  assert.notEqual(r.status, 0, 'refused');
  assert.match(r.stderr, /FRO8#1 "FRO7: In the Drum machine/);
  assert.match(r.stderr, /neither a project nor a reason/);
  assert.match(r.stderr, /--remove-check N/);
  assert.equal(taskOf(home, 'FRO9').checks, undefined, 'nothing written');
});

test('once the stale check is settled the review goes through; --allow-check-owner keeps it, marked accepted', () => {
  const settled = makeHome([{ ...staleEpicCheck, noProject: 'reads a setting, no project involved' }]);
  const ok = run(['tasks', 'review', 'FRO9', ...REVIEW], settled);
  assert.equal(ok.status, 0, ok.stderr);

  const kept = makeHome([staleEpicCheck]);
  const r = run(['tasks', 'review', 'FRO9', ...REVIEW, '--allow-check-owner'], kept);
  assert.equal(r.status, 0, r.stderr);
  assert.match(taskOf(kept, 'FRO8').checks[0].ruleOverride, /allow-check-owner/);
  assert.deepEqual(openCheckFilingProblems(docOf(kept)), [], 'the accepted check is not flagged again');
  const again = run(['tasks', 'review', 'FRO10', ...REVIEW.map(a => a === GOOD.text ? 'In the Mixer panel, is the meter calm at rest?' : a)], kept);
  assert.equal(again.status, 0, again.stderr);
});

test('ch tasks checks --turnkey lists every stale stored check, with every rule, and exits 1', () => {
  const home = makeHome(STALE.map((s, i) => ({ ...s.check, text: `FRO7${i}: ${s.check.text}` })));
  const r = run(['tasks', 'checks', '--turnkey'], home);
  assert.equal(r.status, 1, r.stderr);
  for (let n = 1; n <= STALE.length; n++) assert.match(r.stdout, new RegExp(`^FRO8#${n} `, 'm'), `FRO8#${n}`);
  const clean = makeHome([GOOD]);
  const c = run(['tasks', 'checks', '--turnkey'], clean);
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.match(c.stdout, /Every open check passes/);
});

test('what one review stores never blocks the next sibling: a held website check naming the launcher, a taste line', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-sweep-held-'));
  const PR = 'https://github.com/example/site/pull/42';
  const site = (id, extra = {}) => ticket(id, { project: 'website', ...extra });
  const doc = { version: 1, sections: [
    { id: 'todo', name: 'Todo', tasks: [] },
    { id: 'in-progress', name: 'In Progress', tasks: [
      site('WEB8', { type: 'epic', labels: ['ui'] }),
      site('WEB9', { parentId: 'WEB8', links: [{ url: PR, label: 'PR #42' }] }),
      site('WEB10', { parentId: 'WEB8' }),
    ] },
    { id: 'review', name: 'Ready for review', tasks: [] },
    { id: 'done', name: 'Done', tasks: [] },
  ] };
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  const ev = path.join(home, 'evidence', 'T');
  fs.mkdirSync(ev, { recursive: true });
  for (const f of ['clip.mp4', 'still.png']) fs.writeFileSync(path.join(ev, f), 'x');
  const openGh = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fake-gh-open-'));
  fs.writeFileSync(path.join(openGh, 'gh'), '#!/bin/sh\necho \'{"state":"OPEN","headRefName":"feat/site-y"}\'\n', { mode: 0o755 });
  const runOpen = (args) => {
    const env = { ...process.env, CH_HOME: home, PATH: `${openGh}:${process.env.PATH}` };
    delete env.CH_NO_CHECK_PROJECT_GATE;
    const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env, encoding: 'utf8' });
    return { stderr: r.stderr || '', status: r.status ?? 2 };
  };
  const first = runOpen(['tasks', 'review', 'WEB9', '--shipped', 's',
    '--check', 'On the pricing page, is the table readable next to the plans?', '--check-no-project', '1=a website page, no synth project', '--check-video', '1=T/clip.mp4',
    '--held-pr', 'site deploy is held', '--try-steps', 'Site started with `scripts/launch-web-branch.sh feat/site-y`, open http://localhost:4321/pricing: the table has three columns',
    '--unverified', 'needs-tal: taste: is the table calm | video=T/clip.mp4']);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(taskOf(home, 'WEB8').checks.length >= 2, 'held and taste checks rolled up');
  const next = runOpen(['tasks', 'review', 'WEB10', '--shipped', 's',
    '--check', 'On the docs page, is the menu readable next to the logo?', '--check-no-project', '1=a website page, no synth project', '--check-image', '1=T/still.png', '--evidence', 'T/still.png']);
  assert.equal(next.status, 0, next.stderr);
});
