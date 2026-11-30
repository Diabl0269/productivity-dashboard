/**
 * cli/test/held-pr.test.js
 * PRO92: a check on an unmerged PR says so. `review --held-pr` puts heldPr { pr, branch } on every
 * check of the call (own, taste, the generic "try on branch"), the epic's copy keeps it, the schema
 * accepts / rejects it, and `asks --refresh` clears it once the PR merges (fake gh, synthetic data).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { addChecks, rollUpIntoEpic } from '../../shared/review.js';
import { clearMergedHeldPrs, heldPrError, cleanHeldPr, prNumber } from '../../shared/held-pr.js';
import { validateTasksDoc } from '../lib/schema.js';
import { normalizeChecks } from '../../dashboard/js/tasks-json.js';

const STEPS = 'Open project, in the Mixer panel press Play on the Reverb card: the tail fades out in 2 s';

// PRO100: these fixtures file bare checks; the project-or-reason gate has its own tests (review-project-gate.test.js).
process.env.CH_NO_CHECK_PROJECT_GATE = '1';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');
const PR = 'https://github.com/example/demo/pull/42';
const HELD = { pr: PR, branch: 'feat/demo-branch' };

function makeHome(mutate) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-held-test-'));
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), 'utf8'));
  for (const s of doc.sections) for (const t of s.tasks) for (const st of t.subtasks || []) st.checked = true;
  const t1 = doc.sections.flatMap(s => s.tasks).find(t => t.id === 'T1');
  t1.labels = [];
  t1.links = [{ url: PR, label: 'PR #42' }];
  mutate?.(doc, t1);
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  return home;
}
function fakeGh(state) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fake-gh-'));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho '{"state":"${state}","headRefName":"feat/demo-branch"}'\n`, { mode: 0o755 });
  return bin;
}
const run = (args, home, bin) => {
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env: { ...process.env, CH_HOME: home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? 2 };
};
const taskOf = (home, id) => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections.flatMap(s => s.tasks).find(t => t.id === id);

test('review --held-pr: every check of the call carries heldPr, the generic one too', () => {
  const home = makeHome();
  const r = run(['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Open the panel: the label reads Gain', '--check', 'Second look', '--held-pr', 'real-Mac check', '--try-steps', STEPS], home, fakeGh('OPEN'));
  assert.equal(r.status, 0, r.stderr);
  const t = taskOf(home, 'T1');
  assert.equal(t.checks.length, 3);
  for (const c of t.checks) assert.deepEqual(c.heldPr, HELD, c.text);
  assert.deepEqual(validateTasksDoc(JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'))).errors ?? [], []);
});

test('review --held-pr on a child: the epic copy keeps the label', () => {
  const home = makeHome((doc, t1) => {
    const epic = { id: 'T9', title: 'Epic', type: 'epic', checked: false, priority: 'medium', subtasks: [] };
    doc.sections.find(s => s.id === 'todo').tasks.push(epic);
    t1.parentId = 'T9';
  });
  const r = run(['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Look at the knob', '--held-pr', 'why', '--try-steps', STEPS], home, fakeGh('OPEN'));
  assert.equal(r.status, 0, r.stderr);
  const epic = taskOf(home, 'T9');
  assert.ok(epic.checks.length >= 2);
  for (const c of epic.checks) assert.deepEqual(c.heldPr, HELD, c.text);
  assert.ok(epic.checks.every(c => c.text.startsWith('T1: ')));
});

test('addChecks copies heldPr onto new checks and onto an existing same-text check', () => {
  const task = { checks: [{ text: 'same', checked: false }] };
  addChecks(task, [{ text: 'same', heldPr: HELD }, { text: 'new', heldPr: HELD }]);
  assert.deepEqual(task.checks.map(c => c.heldPr), [HELD, HELD]);
  assert.notEqual(task.checks[0].heldPr, HELD, 'copied, not shared');
});

test('rollUpIntoEpic carries heldPr to the prefixed copy', () => {
  const doc = { sections: [{ id: 'todo', tasks: [{ id: 'E1', type: 'epic' }, { id: 'C1', parentId: 'E1' }] }] };
  rollUpIntoEpic(doc, doc.sections[0].tasks[1], [{ text: 'look', heldPr: HELD }]);
  assert.deepEqual(doc.sections[0].tasks[0].checks[0].heldPr, HELD);
  assert.equal(doc.sections[0].tasks[0].checks[0].text, 'C1: look');
});

test('schema accepts a heldPr with a PR url and a branch (even empty) and rejects the rest', () => {
  const ok = (h) => heldPrError(h, 'x') === '';
  assert.ok(ok(HELD));
  assert.ok(ok({ pr: PR, branch: '' }));
  assert.ok(!ok({ pr: 'https://example.com', branch: 'b' }));
  assert.ok(!ok({ pr: PR }));
  assert.ok(!ok('nope'));
  const doc = { sections: [{ id: 'todo', name: 'To do', tasks: [{ id: 'T1', title: 't', checked: false, checks: [{ text: 'a', checked: false, heldPr: { pr: 'bad', branch: 1 } }] }] }] };
  const res = validateTasksDoc(doc);
  assert.ok((res.errors || []).some(e => /heldPr/.test(e)), JSON.stringify(res));
});

test('dashboard loader keeps a well-formed heldPr and drops a malformed one', () => {
  const [a, b] = normalizeChecks([{ text: 'a', checked: false, heldPr: HELD }, { text: 'b', checked: false, heldPr: { pr: 'x' } }]);
  assert.deepEqual(a.heldPr, HELD);
  assert.equal(b.heldPr, undefined);
  assert.equal(cleanHeldPr(null), null);
  assert.equal(prNumber(PR), '#42');
});

test('clearMergedHeldPrs drops merged labels only, and the task heldPr', () => {
  const other = 'https://github.com/example/demo/pull/7';
  const task = { heldPr: { ...HELD, reason: 'r' }, checks: [{ text: 'a', heldPr: { ...HELD } }, { text: 'b', heldPr: { pr: other, branch: 'x' } }, { text: 'c' }] };
  const state = (u) => (u === PR ? { state: 'MERGED' } : { error: 'offline' });
  const cleared = clearMergedHeldPrs(task, state);
  assert.deepEqual(cleared, [HELD]);
  assert.equal(task.checks[0].heldPr, undefined);
  assert.ok(task.checks[1].heldPr, 'unknown state keeps the label');
  assert.equal(task.heldPr, undefined);
});

test('asks --refresh clears the label on a merged PR and says so', () => {
  const home = makeHome();
  run(['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Look', '--held-pr', 'why', '--try-steps', STEPS], home, fakeGh('OPEN'));
  let r = run(['tasks', 'asks', '--refresh'], home, fakeGh('OPEN'));
  assert.doesNotMatch(r.stdout, /cleared branch label/);
  assert.ok(taskOf(home, 'T1').checks.every(c => c.heldPr));
  r = run(['tasks', 'asks', '--refresh'], home, fakeGh('MERGED'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`cleared branch label on T1 \\(${PR.replace(/[/.]/g, '\\$&')} merged\\)`));
  assert.ok(taskOf(home, 'T1').checks.every(c => !c.heldPr));
});

// FRO1979: the "Try on branch" check shows Open project / Play video like the review's own checks.
import { inheritHeldCheckEvidence } from '../lib/open-pr-gate.js';

test('inheritHeldCheckEvidence: first project and video of the siblings, else their reasons, else nothing', () => {
  const sib = [{ text: 'a', noProject: 'reads a setting' }, { text: 'b', project: 'p/one.agsproj', video: 'v/one.mp4' }, { text: 'c', project: 'p/two.agsproj' }];
  assert.deepEqual(inheritHeldCheckEvidence({ text: 'h' }, sib), { text: 'h', project: 'p/one.agsproj', video: 'v/one.mp4' });
  const reasons = inheritHeldCheckEvidence({ text: 'h' }, [{ text: 'a', noProject: 'no project here', noVideo: 'static label' }]);
  assert.deepEqual(reasons, { text: 'h', noProject: 'no project here', noVideo: 'static label' });
  assert.deepEqual(inheritHeldCheckEvidence({ text: 'h' }, [{ text: 'a' }]), { text: 'h' });
  assert.deepEqual(inheritHeldCheckEvidence({ text: 'h' }, []), { text: 'h' });
});

test('review --held-pr: the held check inherits the sibling check project and video; the gate counts it once', () => {
  const home = makeHome();
  const ev = path.join(home, 'evidence');
  fs.mkdirSync(ev, { recursive: true });
  fs.writeFileSync(path.join(ev, 'demo.agsproj'), 'x');
  fs.writeFileSync(path.join(ev, 'demo.mp4'), 'x');
  const r = run(['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Open the panel: the label reads Gain',
    '--check-project', '1=demo.agsproj', '--check-video', '1=demo.mp4', '--held-pr', 'real-Mac check', '--try-steps', STEPS], home, fakeGh('OPEN'));
  assert.equal(r.status, 0, r.stderr);
  const t = taskOf(home, 'T1');
  assert.equal(t.checks.length, 2);
  const held = t.checks.find(c => /^Try on branch/.test(c.text));
  assert.equal(held.project, 'demo.agsproj');
  assert.equal(held.video, 'demo.mp4');
  assert.deepEqual(held.heldPr, HELD);
});

test('review --held-pr: sibling reasons carry over; no evidence at all stays bare', () => {
  const home = makeHome();
  const r = run(['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Reads Gain', '--check-no-project', '1=reads a setting only', '--check-no-video', '1=static label', '--held-pr', 'why', '--try-steps', STEPS], home, fakeGh('OPEN'));
  assert.equal(r.status, 0, r.stderr);
  const held = taskOf(home, 'T1').checks.find(c => /^Try on branch/.test(c.text));
  assert.equal(held.noProject, 'reads a setting only');
  assert.equal(held.noVideo, 'static label');
  const home2 = makeHome();
  const r2 = run(['tasks', 'review', 'T1', '--shipped', 'a', '--check', 'Look', '--held-pr', 'why', '--try-steps', STEPS], home2, fakeGh('OPEN'));
  assert.equal(r2.status, 0, r2.stderr);
  const bare = taskOf(home2, 'T1').checks.find(c => /^Try on branch/.test(c.text));
  assert.deepEqual(Object.keys(bare).filter(k => ['project', 'video', 'audio', 'noProject', 'noVideo'].includes(k)), []);
});

test('review --held-pr with no new checks: the held check takes the ticket own check evidence', () => {
  const home = makeHome((doc, t1) => { t1.checks = [{ text: 'Existing look', checked: false, project: 'old.agsproj', video: 'old.mp4' }]; });
  const r = run(['tasks', 'review', 'T1', '--shipped', 'a', '--held-pr', 'why', '--try-steps', STEPS], home, fakeGh('OPEN'));
  assert.equal(r.status, 0, r.stderr);
  const held = taskOf(home, 'T1').checks.find(c => /^Try on branch/.test(c.text));
  assert.equal(held.project, 'old.agsproj');
  assert.equal(held.video, 'old.mp4');
});

// WEB40: website/backend checks never inherit a synth project.
test('inheritHeldCheckEvidence: a website or backend ticket gets noProject, not the sibling project', () => {
  const sib = [{ text: 'a', project: 'p/one.agsproj' }];
  assert.deepEqual(inheritHeldCheckEvidence({ text: 'h' }, sib, { project: 'website' }), { text: 'h', noProject: 'website page, no synth project' });
  assert.deepEqual(inheritHeldCheckEvidence({ text: 'h' }, sib, { project: 'backend' }), { text: 'h', noProject: 'backend, no synth project' });
  assert.equal(inheritHeldCheckEvidence({ text: 'h' }, sib, { project: 'agentsynth' }).project, 'p/one.agsproj');
});

// WEB54: the Plan page runs the same clearing on load, so a merged check drops its held label (and its
// Run site button) without `ch tasks asks --refresh`.
test('sweepMergedHeldPrs: a merged PR clears its checks once, an open or unknown one keeps the label', async () => {
  const { sweepMergedHeldPrs } = await import('../../shared/held-pr.js');
  const OPEN = 'https://github.com/example/demo/pull/43';
  const BROKEN = 'https://github.com/example/demo/pull/44';
  const tasks = [
    { id: 'A', checks: [{ text: 'x', heldPr: { pr: PR, branch: 'feat/a' } }, { text: 'y', heldPr: { pr: OPEN, branch: 'feat/b' } }] },
    { id: 'B', checks: [{ text: 'z', heldPr: { pr: PR, branch: 'feat/a' } }, { text: 'w', heldPr: { pr: BROKEN, branch: '' } }] },
    { id: 'C', checks: [{ text: 'plain' }] },
  ];
  const asked = [];
  const saved = [];
  const n = await sweepMergedHeldPrs(tasks, async (u) => {
    asked.push(u);
    if (u === BROKEN) throw new Error('gh failed');
    return u === PR ? 'merged' : 'OPEN';
  }, (t, cleared) => saved.push([t.id, cleared.map(c => c.pr)]));
  assert.equal(n, 2);
  assert.deepEqual(asked.sort(), [BROKEN, OPEN, PR].sort(), 'one lookup per distinct PR');
  assert.deepEqual(saved, [['A', [PR]], ['B', [PR]]]);
  assert.equal(tasks[0].checks[0].heldPr, undefined);
  assert.deepEqual(tasks[0].checks[1].heldPr, { pr: OPEN, branch: 'feat/b' });
  assert.equal(tasks[1].checks[0].heldPr, undefined);
  assert.ok(tasks[1].checks[1].heldPr, 'a failed lookup keeps the label');
  assert.equal(await sweepMergedHeldPrs(tasks, async () => 'MERGED'), 2, 'a later load clears the PRs that merged since');
  assert.ok(tasks.every(t => t.checks.every(c => !c.heldPr)));
});
