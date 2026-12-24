/**
 * cli/test/review-chat-gate.test.js
 * FRO3102 (kind proof-misses-claim): a check about the AI chat attaches a project that carries the conversation
 * (<bundle>.agsproj/review-chat.json), or says why it needs none. Synthetic data only; nothing launches an app.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { chatCheckProblem, isChatCheckText } from '../../shared/chat-check.js';
import { addChecks, checkEvidenceErrors } from '../../shared/review.js';
import { toEvidenceRel, resolveEvidence, openProject } from '../lib/evidence.js';
import { loadTasksJson } from '../../dashboard/js/tasks-json.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');
const WITH = 'T1/one/with chat.agsproj';
const BARE = 'T1/one/bare.agsproj';
const CHAT = 'In the AI panel, is the Replying chip readable?';
const CONVERSATION = '{"messages":[]}';

function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fro3102-'));
  fs.copyFileSync(path.join(__dirname, 'fixtures/tasks.sample.json'), path.join(home, 'tasks.json'));
  const doc = JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8'));
  for (const s of doc.sections) for (const t of s.tasks) for (const st of t.subtasks || []) st.checked = true;
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  for (const rel of [WITH, BARE]) fs.mkdirSync(path.join(home, 'evidence', rel), { recursive: true });
  fs.writeFileSync(path.join(home, 'evidence', WITH, 'review-chat.json'), CONVERSATION);
  return home;
}

function run(args, home, bin) {
  const env = { ...process.env, CH_HOME: home, ...(bin ? { PATH: `${bin}:${process.env.PATH}` } : {}) };
  delete env.CH_NO_CHECK_PROJECT_GATE;
  env.CH_NO_TURNKEY_GATE = '1'; // turnkey-check.test.js owns that gate
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env, encoding: 'utf8' });
  return { stderr: r.stderr || '', status: r.status ?? 2 };
}

const checksOf = (home) => {
  for (const s of JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections) {
    const t = s.tasks.find(x => x.id === 'T1');
    if (t) return t.checks || [];
  }
  return [];
};
const base = ['tasks', 'review', 'T1', '--shipped', 's'];

test('a chat check whose project has no review-chat.json is refused, naming the file and the flag', () => {
  const home = makeHome();
  const r = run([...base, '--check', CHAT, '--check-project', `1=${BARE}`], home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /check 1: "In the AI panel/);
  assert.match(r.stderr, /no T1\/one\/bare\.agsproj\/review-chat\.json/);
  assert.match(r.stderr, /save_project_chat: true.*chat: true.*writes review-chat\.json/);
  assert.match(r.stderr, /--check-no-chat N="<why>"/);
  assert.equal(checksOf(home).length, 0, 'nothing written');
});

test('it is accepted with the conversation in the bundle', () => {
  const home = makeHome();
  const r = run([...base, '--check', CHAT, '--check-project', `1=${WITH}`], home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(checksOf(home)[0].project, WITH);
});

test('--check-no-chat lets it through and the reason is stored', () => {
  const home = makeHome();
  const r = run([...base, '--check', CHAT, '--check-project', `1=${BARE}`, '--check-no-chat', '1=the chat is empty here'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(checksOf(home)[0].noChat, 'the chat is empty here');
});

test('a blank or too short reason is refused', () => {
  const home = makeHome();
  for (const value of ['1=', '1=   ', '1=x']) {
    const r = run([...base, '--check', CHAT, '--check-project', `1=${BARE}`, '--check-no-chat', value], home);
    assert.notEqual(r.status, 0, value);
    assert.match(r.stderr, /--check-no-chat/, value);
  }
  const json = JSON.stringify({ checks: [{ text: CHAT, project: BARE, noChat: '  ' }] });
  const r = run([...base, '--result-json', json], home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /noChat must be 3-200 characters/);
  assert.equal(checksOf(home).length, 0);
});

test('a check that is not about the chat, and a chat check with no project, are untouched', () => {
  const home = makeHome();
  const r = run([...base, '--check', 'Is the Cutoff label readable on the Filter card?', '--check-project', `1=${BARE}`,
    '--check', 'Is the AI panel notice clear?', '--check-no-project', '2=signed-out notice, no project'], home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(checksOf(home).length, 2);
});

test('--result-json checks: refused by their own number, accepted with the file or noChat', () => {
  const home = makeHome();
  const json = (extra) => JSON.stringify({ shipped: ['s'], checks: [{ text: CHAT, project: BARE, ...extra }] });
  const refused = run([...base, '--result-json', json()], home);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--result-json check 1:/);
  const r = run([...base, '--result-json', json({ noChat: 'starts a fresh conversation' })], home);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(checksOf(home)[0].noChat, 'starts a fresh conversation');
});

test('mixed --result-json and --check: a line names the N its --check flags take', () => {
  const home = makeHome();
  const json = JSON.stringify({ checks: [{ text: 'Is the Cutoff label readable?', project: BARE }] });
  const r = run([...base, '--result-json', json, '--check', CHAT, '--check-project', `1=${BARE}`], home);
  assert.match(r.stderr, /- check 1: "In the AI panel/);
});

test('a taste line about the chat is judged too', () => {
  const home = makeHome();
  const r = run([...base, '--check', 'Is the Cutoff label readable?', '--check-project', `1=${WITH}`,
    '--unverified', `needs-tal: taste: is Synthy's answer easy to scan | project=${BARE}`], home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /taste: line: "is Synthy's answer easy to scan"/);
});

test('--force "<why>" overrides, like the project gate', () => {
  const home = makeHome();
  const r = run([...base, '--check', CHAT, '--check-project', `1=${BARE}`, '--force', 'the app cannot save chats yet'], home);
  assert.equal(r.status, 0, r.stderr);
});

test('Open project opens the evidence bundle in place, review-chat.json included', async () => {
  const home = makeHome();
  const rel = toEvidenceRel(home, path.join(home, 'evidence', WITH), 'project');
  assert.equal(run([...base, '--check', CHAT, '--check-project', `1=${rel}`], home).status, 0);
  const bundle = resolveEvidence(home, checksOf(home)[0].project, 'project');
  let opened;
  await openProject({ dataRoot: home, relPath: rel, launch: async (cmd, args) => { opened = args.at(-1); } });
  assert.equal(opened, bundle);
  assert.equal(fs.readFileSync(path.join(opened, 'review-chat.json'), 'utf8'), CONVERSATION);
});

test('noChat survives a re-filed check, lint and the dashboard save', () => {
  const task = { checks: [{ text: CHAT, checked: false }] };
  addChecks(task, [{ text: CHAT, project: BARE, noChat: 'empty chat' }]);
  assert.equal(task.checks[0].noChat, 'empty chat');
  assert.deepEqual(checkEvidenceErrors(task.checks[0], 'c'), []);
  assert.equal(checkEvidenceErrors({ noChat: ' ' }, 'c').length, 1);
  const doc = loadTasksJson(JSON.stringify({ sections: [{ id: 'todo', title: 'Todo', tasks: [{ id: 'T1', title: 't', checks: task.checks }] }] }));
  assert.match(JSON.stringify(doc), /"noChat":"empty chat"/);
});

test('which wording counts as a chat check', () => {
  for (const t of [CHAT, 'Right-click a clip, choose Ask Synthy about this: does the chip name it?', 'Does the assistant answer?',
    'Are the chat chips readable?', 'Is the message field clear?', 'On the applied AI card, press Undo', 'On the song card, press Reply', 'In the AI field type @rev', "Edit your earlier message and pick 'Go back and redo'"]) {
    assert.ok(isChatCheckText(t), t);
  }
  for (const t of ['In the Mixer panel, is the peak field readable?', 'Is the chip on the Filter card clear?', 'Post the short in the Discord chat?', 'Is the error message readable?', 'Does the air sound right?']) {
    assert.ok(!isChatCheckText(t), t);
  }
  assert.equal(chatCheckProblem([{ text: CHAT }], { hasChat: () => false }), null, 'no project: not this rule');
});

// --held-pr adds a "Try on branch" check after the other gates ran, on a project it inherits.
function openPr() {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fro3102-gh-'));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho '{"state":"OPEN","headRefName":"feat/demo"}'\n`, { mode: 0o755 });
  return bin;
}
const PLAIN = 'Is the Cutoff label readable?';
const STEPS = 'Open project, open the AI chat panel and send one message: does the reply fade in smoothly?';
const held = (...more) => [...base, '--check', PLAIN, ...more, '--held-pr', 'real-Mac look', '--try-steps', STEPS,
  '--add-link', 'https://github.com/o/r/pull/1'];

test('the Try on branch check is judged on the project it inherits', () => {
  const home = makeHome();
  const r = run(held('--check-project', `1=${BARE}`), home, openPr());
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /try-steps check: "Try on branch feat\/demo:/);
  assert.equal(checksOf(home).length, 0, 'nothing written');
  const ok = run(held('--check-project', `1=${WITH}`), home, openPr());
  assert.equal(ok.status, 0, ok.stderr);
});

test('the Try on branch check takes the noChat reason with the project, or --force', () => {
  const home = makeHome();
  const r = run(held('--check-project', `1=${BARE}`, '--check-no-chat', '1=starts a fresh conversation'), home, openPr());
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(checksOf(home).map(c => c.noChat), ['starts a fresh conversation', 'starts a fresh conversation']);
  const forced = makeHome();
  const f = run([...held('--check-project', `1=${BARE}`), '--force', 'the app cannot save chats yet'], forced, openPr());
  assert.equal(f.status, 0, f.stderr);
  assert.match(fs.readFileSync(path.join(forced, 'tasks.json'), 'utf8'), /"forcedReview":\s*\{\s*"reason":\s*"the app cannot save chats yet"/);
});
