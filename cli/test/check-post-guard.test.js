/**
 * cli/test/check-post-guard.test.js — PRO224 (kind repeated-or-unclear-check): the tracker refuses a repeated, unclear or
 * joined-up check on every path that posts one: `review`, the epic roll-up, `review --rollup`, `ask`, `update --add-check`
 * and a `needs-tal:` line. Five real cases, rewritten with made-up names, go through the real `ch` with every gate on;
 * the allowed neighbours of each stand beside them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { joinedClipProblem, checkUnclearProblem } from '../../shared/review.js';
import { sameCheck, samePick, summaryCovers, absorbIntoHeld } from '../../shared/check-repeats.js';
import { missingHeldBuildLines } from '../../shared/open-check-sweep.js';
import { parseNeedsTalLine, resolveNeedsTalLine } from '../../shared/needs-tal-lines.js';

const CH_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ch');
const PR = 'https://github.com/example/demo/pull/7';

const PLAIN = 'In the Timeline, play the demo tune from the Part 1 marker. Listen for the bass: in the old take it is hardly there, in the new take it sits under the lead. Which take has the clearer bass: old, new or same?';
const STEPS = "In the Timeline, play the demo tune from the Part 1 marker in the project of this branch's build. Listen for the bass: in the old take it is hardly there, in the new take it sits under the lead and kick. Then reply merge or keep held.";
const PICK_ASK = 'How should you remove a dot from its label: A, B or C?';
const PICK_CHECK = 'Which way to remove a dot from its label on the Shape card looks clearest: A, B or C?';
const ITEM = (name, what) => `Play the ${name} real, then ours, listen for the ${what}: does ours sound like the same kind of sound, or what is missing?`;
const SUMMARY = 'In the drone, flute and gong clips, listen for whether ours sounds like the same kind of sound as the real one: which families are close? Reply with the family names, or none';
const PARTS = "On the bell question in Home, does pressing play on the 'bell' clip give an old bell, a new bell, an old horn, a new horn? Listen for four parts in that order, each about 9 s";
const HALVES = 'In the drone and flute clips, listen for whether ours, the second half of each, sounds like the real first half: does it?';
const VAGUE = 'does the clip play on the surface you answered from? The cause was not reproducible here';

const ticket = (id, extra = {}) => ({ id, title: `Ticket ${id}`, checked: false, priority: 'medium', created: '2026-11-01', updated: null, project: 'frontend', subtasks: [], ...extra });
const check = (text, extra = {}) => ({ text, checked: false, addedAt: '2026-11-02T10:00:00.000Z', noVideo: 'a sound only', noProject: 'the recordings are the point', ...extra });
const ask = (text, extra = {}) => ({ n: 1, text, at: '2026-11-02T10:00:00.000Z', state: 'open', options: [{ key: 'A', text: 'x' }, { key: 'B', text: 'y' }], ...extra });

/** FRO9 with children FRO1 (being filed) and FRO2; `parts` adds fields per ticket, `review` puts FRO1 in Ready for review. */
function makeHome(parts = {}, { review = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-post-guard-'));
  const at = (id, extra) => ticket(id, { ...extra, ...(parts[id] || {}) });
  const c1 = at('FRO1', { parentId: 'FRO9' });
  const doc = { version: 1, sections: [
    { id: 'todo', name: 'Todo', tasks: [] },
    { id: 'in-progress', name: 'In Progress', tasks: [at('FRO9', { type: 'epic' }), at('FRO2', { parentId: 'FRO9' }), ...(review ? [] : [c1])] },
    { id: 'review', name: 'Ready for review', tasks: review ? [c1] : [] },
    { id: 'done', name: 'Done', tasks: [] },
  ] };
  fs.writeFileSync(path.join(home, 'tasks.json'), JSON.stringify(doc));
  const ev = path.join(home, 'evidence', 'T');
  fs.mkdirSync(path.join(ev, 'song.agsproj'), { recursive: true });
  for (const f of ['clip.mp4', 'old.wav', 'new.wav', 'pair.wav', 'bell-then-horn.wav']) fs.writeFileSync(path.join(ev, f), 'x');
  return home;
}

const GH = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-fake-gh-'));
fs.writeFileSync(path.join(GH, 'gh'), '#!/bin/sh\necho \'{"state":"OPEN","headRefName":"feat/demo-branch"}\'\n', { mode: 0o755 });
function run(home, ...args) {
  const env = { ...process.env, CH_HOME: home, PATH: `${GH}:${process.env.PATH}`, CH_NO_CLIP_VERDICT_GATE: '1' };
  delete env.CH_NO_CHECK_PROJECT_GATE; // every gate on: what sessions get
  const r = spawnSync(process.execPath, [CH_SCRIPT, 'tasks', ...args], { env, encoding: 'utf8' });
  return { status: r.status ?? 2, out: `${r.stdout || ''}${r.stderr || ''}` };
}
const taskOf = (home, id) => JSON.parse(fs.readFileSync(path.join(home, 'tasks.json'), 'utf8')).sections.flatMap(s => s.tasks).find(t => t.id === id);

const ev = (home, f) => path.join(home, 'evidence', 'T', f);
/** `review FRO1` with one check, its evidence complete: only the rule under test can refuse it. */
const review = (home, text, ...more) => run(home, 'review', 'FRO1', '--shipped', 'a', '--tests', 'Motion: none. Keyboard: none. Siblings: none', '--ci', 'all passed',
  '--check', text, '--check-project', `1=${ev(home, 'song.agsproj')}`, '--check-video', `1=${ev(home, 'clip.mp4')}`, ...more);
const addCheck = (home, text, ...more) => run(home, 'update', 'FRO1', '--add-check', text, ...more);
const TWO = (home) => ['--check-audio', `1=old=${ev(home, 'old.wav')}`, '--check-audio', `1=new=${ev(home, 'new.wav')}`];
const refused = (home, r, re) => { const c1 = taskOf(home, 'FRO1'); assert.notEqual(r.status, 0, r.out); assert.match(r.out, re); assert.equal((c1.checks || []).length, 0, 'nothing is stored'); assert.notEqual(c1.checked, true); };

test('case 1: a check that repeats an open check of the card is refused by review and --add-check', () => {
  const parts = { FRO9: { checks: [check(`FRO2: ${PLAIN}`, { audio: 'T/old.wav', noRef: 'only one take exists' })] } };
  const twin = PLAIN.replace('hardly there', 'almost gone').replace('the clearer bass', 'the stronger bass');
  let home = makeHome(parts);
  refused(home, review(home, twin), /asked twice[\s\S]*repeats FRO9 check 1/);
  home = makeHome(parts);
  refused(home, addCheck(home, twin), /asked twice[\s\S]*repeats FRO9 check 1/);
  home = makeHome(parts);
  const r = addCheck(home, twin, '--not-same', 'another build');
  assert.equal(r.status, 0, r.out);
});

test('case 1: review --rollup leaves the repeating child in review and says why', () => {
  const home = makeHome({ FRO9: { checks: [check(`FRO2: ${PLAIN}`)] }, FRO1: { checks: [check(PLAIN.replace('hardly', 'barely'))], result: { at: '2026-11-02T10:00:00.000Z', shipped: ['a'] } } }, { review: true });
  const r = run(home, 'review', '--rollup');
  assert.match(r.out, /left in review: FRO1: asked twice/);
  assert.equal(taskOf(home, 'FRO9').checks.length, 1);
});

test('case 1: a plain check and its "Try on branch" twin of one review become the held check, with the question', () => {
  const home = makeHome({ FRO1: { links: [{ url: PR, label: 'PR #7' }] } });
  const app = path.join(home, 'wt', 'demo-branch', 'build', 'Demo.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'MacOS', 'x'), 'x');
  fs.writeFileSync(ev(home, 'still.png'), 'x');
  const args = [PLAIN, ...TWO(home), '--check-image', `1=${ev(home, 'still.png')}`, '--check-link', '1=https://example.com/board', '--held-pr', 'the reviewer decides by ear', '--try-steps', STEPS, '--build-app', app];
  const r = review(home, ...args);
  assert.equal(r.status, 0, r.out);
  const { checks } = taskOf(home, 'FRO9');
  assert.equal(checks.length, 1, JSON.stringify(checks));
  assert.match(checks[0].text, /^FRO1: Try on branch feat\/demo-branch: .*Which take has the clearer bass: old, new or same\? Then reply merge or keep held\.$/);
  assert.equal(checks[0].clips.length, 2);
  assert.match(checks[0].image, /still\.png$/);
  assert.ok(checks[0].link, 'the plain check\'s board stays');
  assert.equal(checks[0].heldPr.branch, 'feat/demo-branch');
  const again = review(home, ...args);
  assert.equal(again.status, 0, `the same review again is no repeat: ${again.out}`);
  assert.equal(taskOf(home, 'FRO9').checks.length, 1);
});

test('case 2: a pick asked on a sibling, open or answered, is refused as a check and as a second ask', () => {
  for (const state of [{}, { state: 'answered', answer: 'B' }]) {
    const parts = { FRO2: { asks: [ask(PICK_ASK, state)] } };
    let home = makeHome(parts);
    refused(home, review(home, PICK_CHECK), /FRO2 already asks/);
    home = makeHome(parts);
    refused(home, addCheck(home, PICK_CHECK), /FRO2 already asks/);
    home = makeHome(parts);
    const r = run(home, 'ask', 'FRO1', PICK_CHECK, '--option', 'A: x', '--option', 'B: y', '--details', 'On the Shape card, click a dot label and try each of the three ways to remove it.', '--video', ev(home, 'clip.mp4'));
    assert.notEqual(r.status, 0);
    assert.match(r.out, state.state ? /already have answered/ : /--same-as FRO2/);
    home = makeHome(parts);
    refused(home, review(home, 'In the Mixer panel, is the meter readable at a glance?', '--ask', PICK_CHECK, '--ask-details', 'On the Shape card, click a dot label and try each of the three ways to remove it.'), /--ask .*FRO2 already asks/);
  }
});

test('case 2: a pick check that repeats an open question of the epic can still be linked with --same-judgement', () => {
  const text = PICK_CHECK.replace('looks clearest', 'looks the clearest');
  const parts = { FRO9: { asks: [ask(PICK_CHECK)] } };
  let home = makeHome(parts);
  refused(home, review(home, text), /pass --same-judgement/);
  home = makeHome(parts);
  const r = review(home, text, '--same-judgement');
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(taskOf(home, 'FRO9').asks[0].checkRefs, [{ id: 'FRO9', text: `FRO1: ${text}` }]);
  home = makeHome(parts);
  refused(home, addCheck(home, text), /FRO9 already asks/);
});

test('case 2 allowed: another pick in the epic, and a look at the built pick', () => {
  const parts = { FRO2: { asks: [ask(PICK_ASK, { state: 'answered', answer: 'B' })] } };
  for (const text of ['On the Shape card, which label style reads best when switched off: A, B or C?', 'On the Shape card, hover a dot label: is the remove cross calm enough beside the dot?']) {
    const home = makeHome(parts);
    const r = review(home, text);
    assert.equal(r.status, 0, r.out);
  }
});

test('case 3: a summary over things that have their own checks is refused by review and --add-check', () => {
  const parts = { FRO9: { checks: [check(`FRO2: ${ITEM('drone', 'low hum')}`), check(`FRO2: ${ITEM('gong', 'long ring')}`)] } };
  let home = makeHome(parts);
  refused(home, review(home, SUMMARY, '--check-audio', `1=drone=${ev(home, 'old.wav')}`, '--check-audio', `1=gong=${ev(home, 'new.wav')}`), /sums up 2 things/);
  home = makeHome(parts);
  refused(home, addCheck(home, SUMMARY), /sums up 2 things/);
  assert.deepEqual(summaryCovers(SUMMARY, [ITEM('harp', 'pluck'), ITEM('bird', 'chirp')]), []);
});

test('case 4: a joined recording is refused in a check, an ask, a clip attached later and a roll-up', () => {
  let home = makeHome();
  refused(home, review(home, PARTS, '--check-audio', `1=bell=${ev(home, 'bell-then-horn.wav')}`, '--check-no-ref', '1=one recording in four parts'), /joined into one clip/);
  home = makeHome();
  refused(home, review(home, HALVES, ...TWO(home)), /joined into one clip/);
  home = makeHome();
  const asked = run(home, 'ask', 'FRO1', 'Which bell should the app use?', '--option', 'A: old', '--option', 'B: new', '--details', 'On the Bell card, press play: two sounds in that order, the second half of each is the new one.',
    '--audio', `one=${ev(home, 'old.wav')}`, '--audio', `two=${ev(home, 'new.wav')}`);
  assert.notEqual(asked.status, 0);
  assert.match(asked.out, /joined into one clip/);
  home = makeHome();
  refused(home, addCheck(home, 'On the Bell card, is the new bell softer than the old one?', '--check-audio', `1=bells=${ev(home, 'pair.wav')}`), /joined into one clip/);
  home = makeHome({ FRO1: { checks: [check(PARTS, { audio: 'T/bell-then-horn.wav', noRef: 'one recording in four parts' })], result: { at: '2026-11-02T10:00:00.000Z', shipped: ['a'] } } }, { review: true });
  assert.match(run(home, 'review', '--rollup').out, /left in review: FRO1: [\s\S]*joined into one clip/);
});

test('case 4 allowed: separate clips played one after the other, and one sound that changes', () => {
  assert.equal(joinedClipProblem('Play the drone real, then ours slow, then ours fast', { audio: ['T/real.wav', 'T/slow.wav', 'T/fast.wav'] }), '');
  assert.equal(joinedClipProblem('Play pair 1 real, then ours', { audio: ['T/pair-1-real.wav', 'T/pair-1-ours.wav'] }), '');
  assert.equal(joinedClipProblem('Turn Width up: does it spread wide?', { audio: ['T/width0-then-100.wav'] }), '');
  assert.notEqual(joinedClipProblem('Does the new part change enough?', { audio: ['T/part-A-old-B-new.wav'] }), '');
});

test('case 5: a check or needs-tal line that says nowhere to look is refused; the reason tag never reaches the reader', () => {
  let home = makeHome();
  const bare = (text, ...more) => run(home, 'review', 'FRO1', '--shipped', 'a', '--check', text, '--check-no-video', '1=a sound only', '--check-no-project', '1=the recordings are the point', ...more);
  refused(home, bare(`hardware: ${VAGUE}`), /nobody can place/);
  home = makeHome();
  refused(home, addCheck(home, `hardware: ${VAGUE}`), /nobody can place/);
  home = makeHome();
  refused(home, run(home, 'review', 'FRO1', '--shipped', 'a', '--no-checks', 'nothing to try by hand here', '--unverified', `needs-tal: hardware: ${VAGUE}`), /nobody can place/);
  home = makeHome({ FRO1: { checks: [check(VAGUE)], result: { at: '2026-11-02T10:00:00.000Z', shipped: ['a'] } } }, { review: true });
  assert.match(run(home, 'review', '--rollup').out, /left in review: FRO1/);

  home = makeHome();
  const ok = addCheck(home, 'hardware: in the Mixer panel, does a real controller knob move the fader?');
  assert.equal(ok.status, 0, ok.out);
  assert.equal(taskOf(home, 'FRO1').checks[0].text, 'in the Mixer panel, does a real controller knob move the fader?');
  const line = 'needs-tal: hardware: a real knob moves the fader';
  assert.equal(parseNeedsTalLine(line).text, 'a real knob moves the fader');
  for (const shown of ['a real knob moves the fader', 'hardware: a real knob moves the fader']) {
    assert.ok(resolveNeedsTalLine([{ id: 'FRO1', result: { unverified: [line] } }], shown), 'ticking the shown line still finds the stored one');
  }
  assert.equal(checkUnclearProblem({ text: VAGUE, video: 'T/clip.mp4' }), null);
});

test('the same words about another thing are not a repeat', () => {
  const c = (text, audio) => ({ text, audio });
  assert.equal(sameCheck(c('In the Mixer panel, press Play on the Echo card. Does the tail fade out softly?'), c('In the Mixer panel, press Play on the Echo card. Is the tail fading out softly?')), true, 'only the sentence start differs');
  assert.equal(sameCheck(c('In Theme One, every number on the strips sits centred in its field'), c('In Theme Two, every number on the strips sits centred in its field')), false);
  assert.equal(sameCheck(c('Listen to the clip: does ours read as a drone?', 'T/a.wav'), c('Listen to the clip: does ours read as a gong?', 'T/b.wav')), false);
  assert.equal(samePick('Which R9 bell is closer to the real one: A, B or none?', { text: 'Which R6 bell is closer to the real one: A, B or none?' }), false);
  const heldQ = absorbIntoHeld(`Try on branch x: ${STEPS.replace(' Then reply', ' Is the kick still loud? Then reply')}`, [{ text: PLAIN }, { text: PLAIN }]);
  assert.match(heldQ.text, /Is the kick still loud\? Which take has the clearer bass: old, new or same\? Then reply/, 'a held check with its own question gets the other one too');
  assert.equal(heldQ.dropped.length, 1);
  assert.deepEqual(absorbIntoHeld(`Try on branch x: ${STEPS}`, [{ text: 'In the Mixer panel, is the meter readable?' }]).dropped, []);
});

test('an open check about an unmerged PR whose build is gone is listed by the sweep', () => {
  const doc = { sections: [{ id: 'in-progress', tasks: [ticket('FRO1', { checks: [check('Try it', { heldPr: { pr: PR, branch: 'feat/x', buildApp: '/builds/x/Demo.app' } })] })] }] };
  assert.match(missingHeldBuildLines(doc, () => false)[0], /FRO1#1 .*build of branch feat\/x is gone/);
  assert.deepEqual(missingHeldBuildLines(doc, () => true), []);
});
