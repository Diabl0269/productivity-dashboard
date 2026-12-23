/**
 * cli/test/epic-ready.test.js
 * PRO61 / PRO62: epic Ready state (shared/epic-ready.js), lanes that no longer depend on pins,
 * `ch tasks ready`, pins meaning focus, and review cards. Synthetic data only.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { emptyLaterEpics, epicReadiness, openEpicReadiness, readinessLabel, howToCheckText, plainReasonLine } from '../../shared/epic-ready.js';
import { computeRunPlan } from '../../shared/run-plan.js';
import { dependantsNeedingAsk } from '../../shared/dependant-wait.js';
import { cleanupPins } from '../../shared/pin-rules.js';
import { normalizeMeta } from '../lib/schema.js';
import { normalizeTasksMeta } from '../../dashboard/js/tasks-json.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CH_SCRIPT = path.resolve(__dirname, '../../ch');

const PLAIN = (how = 'open the panel and look at the title') =>
  `## In plain words\n**What you'll notice:** x\n**Why it matters:** y\n**How to check it:** ${how}\n\n## Technical detail (for Claude)\nz`;
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, checked: false, priority: 'medium', type: 'task', subtasks: [], description: PLAIN(), ...extra });
const epic = (id, extra = {}) => task(id, { type: 'epic', title: `Epic ${id}`, lane: 'a', description: '', ...extra });
const mk = (bySection, meta) => ({
  version: 1,
  meta: meta || { dailyPlan: { date: '2026-01-01', taskIds: [], carriedIds: [] } },
  sections: Object.entries(bySection).map(([id, tasks]) => ({ id, name: id, tasks })),
});
const ready = (doc, id) => openEpicReadiness(doc).find(r => r.id === id);

test('ready: todo epic with a runnable child that says how to check it', () => {
  const doc = mk({ todo: [epic('E1'), task('T1', { parentId: 'E1', labels: ['model:haiku'] })] });
  const r = ready(doc, 'E1');
  assert.equal(r.ready, true);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.auto, false);
  assert.equal(r.model, 'sonnet');
  assert.equal(readinessLabel(r), 'Ready');
  assert.deepEqual(r.children, [{ id: 'T1', title: 'Task T1', section: 'todo', runnable: true, why: null, model: 'haiku', needsComputerUse: false, blockedBy: [] }]);
});

test('Auto label shows as Ready · Auto; opus child makes the epic opus', () => {
  const doc = mk({ 'in-progress': [epic('E1', { labels: ['auto'] }), task('T1', { parentId: 'E1', labels: ['model:opus'] })] });
  const r = ready(doc, 'E1');
  assert.equal(r.ready && r.auto, true);
  assert.equal(r.model, 'opus');
  assert.equal(readinessLabel(r), 'Ready · Auto');
});

test('not ready: backlog, later bucket and future bucket, with plain reasons', () => {
  const doc = mk({
    backlog: [epic('E1'), task('T1', { parentId: 'E1' })],
    todo: [epic('E2', { title: 'Timeline: later' }), task('T2', { parentId: 'E2' }),
      epic('E3', { title: 'Custom module (future)' }), task('T3', { parentId: 'E3' })],
  });
  assert.deepEqual(ready(doc, 'E1').reasons, ['in backlog']);
  assert.deepEqual(ready(doc, 'E2').reasons, ['a later bucket']);
  assert.deepEqual(ready(doc, 'E3').reasons, ['a later bucket']);
  assert.match(readinessLabel(ready(doc, 'E1')), /^Not ready: in backlog$/);
});

test('PRO138: a pick or co-task gates only the tickets that wait on it; with no free sibling the epic still waits', () => {
  const doc = mk({
    todo: [epic('E1'), task('P1', { parentId: 'E1', title: 'Co-task: pick the colours' }),
      task('T1', { parentId: 'E1', blockedBy: ['P1'] }), task('T2', { parentId: 'E1' })],
  });
  const r = ready(doc, 'E1');
  assert.equal(r.ready, true, 'T2 is free to run');
  assert.deepEqual(r.reasons, []);
  assert.deepEqual(r.waitingPicks, ['P1']);
  const t1 = r.children.find(c => c.id === 'T1');
  assert.equal(t1.runnable, false);
  assert.equal(t1.why, 'waits on your pick P1');
  assert.deepEqual(t1.blockedBy, ['P1']);
  assert.equal(r.children.find(c => c.id === 'T2').runnable, true);
  // No free sibling: the pick still holds the whole epic.
  const stuck = mk({ todo: [epic('E1'), task('P1', { parentId: 'E1', title: 'Co-task: pick the colours' }), task('T1', { parentId: 'E1', blockedBy: ['P1'] })] });
  assert.equal(ready(stuck, 'E1').ready, false);
  assert.deepEqual(ready(stuck, 'E1').reasons, ['waits on your pick P1']);
  assert.deepEqual(ready(stuck, 'E1').waitingPicks, []);
  // A plain co-task that gates nothing does not stop the other work.
  const solo = mk({ todo: [epic('E1'), task('P1', { parentId: 'E1', title: 'Co-task: send the form' }), task('T2', { parentId: 'E1' })] });
  assert.equal(ready(solo, 'E1').ready, true);
  // Once the pick is done the epic is ready again.
  const done = mk({ todo: [epic('E1'), task('T1', { parentId: 'E1', blockedBy: ['P1'] })], done: [task('P1', { parentId: 'E1', title: 'Co-task: pick', checked: true })] });
  assert.equal(ready(done, 'E1').ready, true);
});

test('PRO138: an epic blocker whose open tickets all wait on Tal is a soft blocker', () => {
  const doc = mk({
    todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }),
      epic('B1'), task('P1', { parentId: 'B1', title: 'Co-task: send the form' }), task('W1', { parentId: 'B1', waitingOn: 'Tal' })],
    backlog: [task('K1', { parentId: 'B1' })],
  });
  const r = ready(doc, 'E1');
  assert.equal(r.ready, true);
  assert.deepEqual(r.softBlockers, ['B1']);
  assert.deepEqual(r.reasons, []);
  // A runnable ticket under the blocker keeps it hard.
  const hard = mk({ todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }), epic('B1'), task('R1', { parentId: 'B1' }), task('W1', { parentId: 'B1', waitingOn: 'Tal' })] });
  assert.deepEqual(ready(hard, 'E1').reasons, ['waits on B1']);
  assert.deepEqual(ready(hard, 'E1').softBlockers, []);
  // So does a ticket in progress, and a non-epic blocker.
  const prog = mk({ todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }), epic('B1'), task('W1', { parentId: 'B1', waitingOn: 'Tal' })], 'in-progress': [task('I1', { parentId: 'B1', waitingOn: 'Tal' })] });
  assert.deepEqual(ready(prog, 'E1').reasons, ['waits on B1']);
  const plain = mk({ todo: [epic('E1'), task('T1', { parentId: 'E1', blockedBy: ['X1'] }), task('T2', { parentId: 'E1', blockedBy: ['X1'] }), task('X1', { waitingOn: 'Tal' })] });
  assert.equal(ready(plain, 'E1').ready, false, 'child-level blockedBy is unchanged');
  const nonEpic = mk({ todo: [epic('E1', { blockedBy: ['X1'] }), task('T1', { parentId: 'E1' }), task('X1', { waitingOn: 'Tal' })] });
  assert.deepEqual(ready(nonEpic, 'E1').reasons, ['waits on X1']);
});

test('PRO138: two epics that wait on each other stay hard blockers (no infinite recursion)', () => {
  const doc = mk({
    todo: [epic('A', { blockedBy: ['B'] }), task('TA', { parentId: 'A', waitingOn: 'Tal' }),
      epic('B', { blockedBy: ['A'] }), task('TB', { parentId: 'B', waitingOn: 'Tal' })],
  });
  for (const r of openEpicReadiness(doc)) assert.equal(r.ready, false);
  assert.deepEqual(ready(doc, 'A').softBlockers, []);
});

test('not ready: a runnable child with no How to check it', () => {
  const doc = mk({ todo: [epic('E1'), task('FRO12', { parentId: 'E1', description: '## In plain words\n**What you\'ll notice:** x' }), task('T2', { parentId: 'E1' })] });
  assert.deepEqual(ready(doc, 'E1').reasons, ['FRO12 has no How to check it']);
  // The line must sit inside "In plain words", not in the technical section.
  assert.equal(howToCheckText(task('X', { description: '## In plain words\nx\n\n## Technical detail\nHow to check it: no' })), null);
});

test('held children are not runnable but do not block the epic by themselves', () => {
  const doc = mk({ todo: [epic('E1'), task('T1', { parentId: 'E1', labels: ['deploy'] }), task('T2', { parentId: 'E1' })] });
  const r = ready(doc, 'E1');
  assert.equal(r.ready, true);
  const t1 = r.children.find(c => c.id === 'T1');
  assert.equal(t1.runnable, false);
  assert.equal(t1.why, 'held: deploy');
  const allHeld = mk({ todo: [epic('E1'), task('T1', { parentId: 'E1', labels: ['money'] })] });
  assert.equal(ready(allHeld, 'E1').ready, false);
  for (const l of ['public-post', 'needs-approval']) {
    assert.equal(ready(mk({ todo: [epic('E', {}), task('T', { parentId: 'E', labels: [l] })] }), 'E').children[0].runnable, false);
  }
});

test('blocked children and blocked epics', () => {
  const doc = mk({
    todo: [epic('E1'), task('T1', { parentId: 'E1', blockedBy: ['T9'] }), task('T9')],
  });
  const r = ready(doc, 'E1');
  assert.equal(r.ready, false);
  assert.deepEqual(r.children[0].blockedBy, ['T9']);
  assert.equal(r.children[0].why, 'blocked by T9');
  const epicBlocked = mk({ todo: [epic('E1', { blockedBy: ['E2'] }), task('T1', { parentId: 'E1' }), epic('E2', { lane: 'b' }), task('T2', { parentId: 'E2' })] });
  assert.deepEqual(ready(epicBlocked, 'E1').reasons, ['waits on E2']);
});

test('needsComputerUse: label or How to check it wording; the child stays runnable', () => {
  const doc = mk({ todo: [epic('E1'),
    task('T1', { parentId: 'E1', labels: ['computer-use'] }),
    task('T2', { parentId: 'E1', description: PLAIN('Use the menu bar to open Preferences') }),
    task('T3', { parentId: 'E1', description: PLAIN('Look at it in another app') }),
    task('T4', { parentId: 'E1' })] });
  const cu = Object.fromEntries(ready(doc, 'E1').children.map(c => [c.id, [c.needsComputerUse, c.runnable]]));
  assert.deepEqual(cu, { T1: [true, true], T2: [true, true], T3: [true, true], T4: [false, true] });
});

test('needsComputerUse: a decision saying the ticket waits for a run Tal starts; the child stays runnable', () => {
  const dec = text => [{ at: '2026-01-01T00:00:00Z', text }];
  const doc = mk({ todo: [epic('E1'),
    task('T1', { parentId: 'E1', decisions: dec('Skipped. Waits for a run Tal starts.') }),
    task('T2', { parentId: 'E1', decisions: dec('Chose option B') }),
    task('T3', { parentId: 'E1', decisions: ['Left for a run Tal starts'] })] });
  const cu = Object.fromEntries(ready(doc, 'E1').children.map(c => [c.id, [c.needsComputerUse, c.runnable]]));
  assert.deepEqual(cu, { T1: [true, true], T2: [false, true], T3: [true, true] });
});

test('wait-until label: the child is not runnable until that day, then it is', () => {
  const doc = mk({ todo: [epic('E1'),
    task('T1', { parentId: 'E1', labels: ['wait-until:2999-01-01'] }),
    task('T2', { parentId: 'E1', labels: ['wait-until:2000-01-01'] }),
    task('T3', { parentId: 'E1', labels: ['wait-until:soon'] })] });
  const c = Object.fromEntries(ready(doc, 'E1').children.map(x => [x.id, [x.runnable, x.why]]));
  assert.deepEqual(c, { T1: [false, 'waits until 2999-01-01'], T2: [true, null], T3: [true, null] });
});

test('snoozeUntil in the future: the child is not runnable until that day (PRO181)', () => {
  const doc = mk({ todo: [epic('E1'),
    task('T1', { parentId: 'E1', snoozeUntil: '2999-01-01' }),
    task('T2', { parentId: 'E1', snoozeUntil: '2000-01-01' }),
    task('T3', { parentId: 'E1', snoozeUntil: '2000-01-01', labels: ['wait-until:2999-02-02'] })] });
  const c = Object.fromEntries(ready(doc, 'E1').children.map(x => [x.id, [x.runnable, x.why]]));
  assert.deepEqual(c, { T1: [false, 'waits until 2999-01-01'], T2: [true, null], T3: [false, 'waits until 2999-02-02'] });
});

test('lanes hold in-progress and Ready epics even when nothing is pinned', () => {
  const doc = mk({
    'in-progress': [epic('E1', { lane: 'x', description: '' }), task('T1', { parentId: 'E1', description: '' })],
    todo: [epic('E2', { lane: 'y' }), task('T2', { parentId: 'E2' }), epic('E3', { lane: 'z', title: 'Z: later' }), task('T3', { parentId: 'E3' })],
    backlog: [epic('E4', { lane: 'w' }), task('T4', { parentId: 'E4' })],
  });
  const plan = computeRunPlan(doc);
  // PRO82: not-ready and backlog epics get their lane too, but only in its Later group (never in now).
  assert.deepEqual(plan.lanes.map(l => l.lane).sort(), ['w', 'x', 'y', 'z']);
  assert.deepEqual(plan.lanes.filter(l => l.now.length).map(l => l.lane).sort(), ['y']);
  assert.deepEqual(plan.lanes.flatMap(l => l.laterEpics.map(c => c.id)).sort(), ['E3', 'E4']);
  assert.deepEqual(plan.readiness.map(r => [r.id, r.ready]), [['E1', false], ['E2', true], ['E3', false], ['E4', false]]);
  assert.deepEqual(plan.doneEpics, []);
});

test('pins: hand pins are normalized and kept, in the CLI schema and the dashboard one', () => {
  const meta = { dailyPlan: { date: '2026-01-01', taskIds: ['T1'], carriedIds: [], handPinnedIds: ['T1', 'T1', ' T2 '] } };
  assert.deepEqual(normalizeMeta(meta).dailyPlan.handPinnedIds, ['T1', 'T2']);
  assert.deepEqual(normalizeTasksMeta(meta).dailyPlan.handPinnedIds, ['T1', 'T2']);
  assert.equal('handPinnedIds' in normalizeMeta({ dailyPlan: { taskIds: [] } }).dailyPlan, false);
});

test('cleanupPins keeps in-progress and hand pins, drops the rest and finished epics', () => {
  const doc = mk({
    'in-progress': [epic('E1')],
    todo: [epic('E2'), epic('E3'), task('T9')],
    backlog: [epic('E4')],
    done: [epic('E5', { checked: true })],
  }, { dailyPlan: { date: '2026-01-01', taskIds: ['E1', 'E2', 'E3', 'E4', 'E5', 'T9', 'GONE1'], carriedIds: ['E2'], handPinnedIds: ['E3', 'E5'] } });
  const dry = cleanupPins(doc, { dryRun: true });
  assert.deepEqual(dry.map(d => d.id), ['E2', 'E4', 'E5', 'GONE1']);
  assert.equal(doc.meta.dailyPlan.taskIds.length, 7, 'dry run changes nothing');
  cleanupPins(doc);
  assert.deepEqual(doc.meta.dailyPlan.taskIds, ['E1', 'E3', 'T9']);
  assert.deepEqual(doc.meta.dailyPlan.carriedIds, []);
  assert.deepEqual(doc.meta.dailyPlan.handPinnedIds, ['E3']);
});

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function home(doc) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-ready-'));
  fs.writeFileSync(path.join(h, 'tasks.json'), JSON.stringify(doc));
  return h;
}
const ch = (h, ...args) => {
  const r = spawnSync(process.execPath, [CH_SCRIPT, ...args], { env: { ...process.env, CH_HOME: h }, encoding: 'utf8' });
  return { status: r.status, out: r.stdout, err: r.stderr };
};
const read = h => JSON.parse(fs.readFileSync(path.join(h, 'tasks.json'), 'utf8'));
const find = (doc, id) => { for (const s of doc.sections) { const t = s.tasks.find(x => x.id === id); if (t) return { t, s: s.id }; } return null; };

const cliDoc = () => mk({
  todo: [epic('T1', { labels: ['model:sonnet'] }), task('T2', { parentId: 'T1' }), epic('T3', { lane: 'b', title: 'Timeline: later', labels: ['model:sonnet'] }), task('T4', { parentId: 'T3' })],
  backlog: [epic('T5', { lane: 'c', labels: ['model:sonnet'] }), task('T6', { parentId: 'T5' })],
  'in-progress': [],
});

test('CLI: ch tasks ready lists Ready and Not ready; --auto keeps Ready + Auto; --json shape', () => {
  const h = home(cliDoc());
  const text = ch(h, 'tasks', 'ready');
  assert.equal(text.status, 0, text.err);
  assert.match(text.out, /\[ready\] +T1 /);
  assert.match(text.out, /Not ready: a later bucket/);
  assert.match(text.out, /Not ready: in backlog/);
  assert.equal(ch(h, 'tasks', 'ready', '--auto').out.trim(), 'No epic is Ready with Auto on.');

  assert.equal(ch(h, 'tasks', 'update', 'T1', '--add-label', 'auto').status, 0);
  assert.equal(ch(h, 'tasks', 'update', 'T3', '--add-label', 'auto').status, 0);
  const json = JSON.parse(ch(h, 'tasks', 'ready', '--json').out);
  assert.deepEqual(json.epics.map(e => [e.id, e.ready, e.auto]), [['T1', true, true], ['T3', false, true], ['T5', false, false]]);
  assert.deepEqual(Object.keys(json.epics[0].children[0]), ['id', 'title', 'section', 'runnable', 'why', 'model', 'needsComputerUse', 'blockedBy']);
  const auto = JSON.parse(ch(h, 'tasks', 'ready', '--json', '--auto').out);
  assert.deepEqual(auto.epics.map(e => e.id), ['T1']);

  const rp = ch(h, 'tasks', 'runplan');
  assert.match(rp.out, /Ready state/);
  assert.match(rp.out, /T1\s.*-\s+Ready · Auto/);
  assert.match(rp.out, /T3\s.*-\s+Not ready: a later bucket \(Auto is on\)/);
  assert.match(rp.out, /T5\s.*-\s+Not ready: in backlog/);
  assert.match(rp.out, /Lane: A/, 'the ready epic gets a lane although nothing is pinned');
  assert.match(rp.out, /Epics in one lane run in order; lanes run side by side/);
});

test('CLI: plan --pin remembers a hand pin, --unpin forgets it, --cleanup-pins keeps in-progress + hand pins', () => {
  const doc = cliDoc();
  doc.sections.find(s => s.id === 'in-progress').tasks.push(epic('T7', { lane: 'd' }));
  const h = home(doc);
  assert.equal(ch(h, 'tasks', 'plan', '--pin', 'T1', '--pin', 'T5', '--pin', 'T7', '--pin', 'T3').status, 0);
  assert.deepEqual(read(h).meta.dailyPlan.handPinnedIds, ['T1', 'T5', 'T7', 'T3']);
  assert.equal(ch(h, 'tasks', 'plan', '--unpin', 'T3').status, 0);
  assert.deepEqual(read(h).meta.dailyPlan.handPinnedIds, ['T1', 'T5', 'T7']);

  // Make T1 and T5 look auto-pinned rather than hand-pinned.
  const d = read(h);
  d.meta.dailyPlan.handPinnedIds = ['T1'];
  fs.writeFileSync(path.join(h, 'tasks.json'), JSON.stringify(d));
  const dry = JSON.parse(ch(h, 'tasks', 'plan', '--cleanup-pins', '--dry-run', '--json').out);
  assert.deepEqual(dry.unpinned.map(u => u.id), ['T5']);
  assert.equal(dry.dryRun, true);
  assert.deepEqual(read(h).meta.dailyPlan.taskIds, ['T1', 'T5', 'T7'], 'dry run keeps every pin');
  const real = ch(h, 'tasks', 'plan', '--cleanup-pins');
  assert.match(real.out, /unpinned T5 /);
  assert.deepEqual(read(h).meta.dailyPlan.taskIds, ['T1', 'T7']);
});

test('CLI: moving an epic to in-progress pins it; a todo epic stays unpinned', () => {
  const h = home(cliDoc());
  assert.deepEqual(read(h).meta.dailyPlan.taskIds, []);
  const r = ch(h, 'tasks', 'move', 'T1', 'in-progress');
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(read(h).meta.dailyPlan.taskIds, ['T1']);
  assert.equal('handPinnedIds' in read(h).meta.dailyPlan, false, 'an auto pin is not a hand pin');
});


// PRO85: structured reasons {kind, ids, text} next to the strings.
test('structured reasons: one {kind, ids, text} per reason string, in the same order', () => {
  const doc = mk({ todo: [epic('E1', { title: 'Mixer: later' }), task('T1', { parentId: 'E1', description: 'raw prose' })] });
  const r = ready(doc, 'E1');
  assert.equal(r.reasonDetails.length, r.reasons.length);
  assert.deepEqual(r.reasonDetails.map(d => d.kind), ['later-bucket', 'no-check']);
  assert.deepEqual(r.reasonDetails[1].ids, ['T1']);
  assert.deepEqual(ready(mk({ todo: [epic('E2')] }), 'E2').reasonDetails.map(d => [d.kind, d.ids]), [['empty', []]]);
});

test('plain wording names the one ticket and what to add, never "No ticket says"', () => {
  const doc = mk({ todo: [epic('E1'), task('FRO1507', { parentId: 'E1', description: 'a raw description' })] });
  const r = ready(doc, 'E1');
  assert.equal(r.reasonDetails[0].text, "FRO1507 needs a 'How to check it' line (in its In plain words section)");
  assert.equal(plainReasonLine(r), r.reasonDetails[0].text);
  assert.ok(!/No ticket says/.test(plainReasonLine(r)));
  assert.deepEqual(r.reasons, ['FRO1507 has no How to check it'], 'the short string stays for the CLI');
});

test('wording per kind: backlog, parked, pick, co-task, blocker, blocked, held', () => {
  const kinds = doc => Object.fromEntries(ready(doc, 'E1').reasonDetails.map(d => [d.kind, d.text]));
  assert.match(kinds(mk({ backlog: [epic('E1'), task('T1', { parentId: 'E1' })] })).backlog, /^Ideas waiting for your go/);
  const parked = ready(mk({ todo: [epic('E1')], backlog: [task('T1', { parentId: 'E1' })] }), 'E1');
  assert.equal(parked.reasonDetails[0].kind, 'parked');
  assert.deepEqual(parked.reasonDetails[0].ids, ['T1']);
  assert.equal(parked.reasonDetails[0].text, 'Not ready: its only ticket, T1, is in backlog; move it to To do');
  assert.deepEqual(parked.promotable, ['T1']);
  assert.match(kinds(mk({ todo: [epic('E1', { blocked: true }), task('T1', { parentId: 'E1' })] }))['blocked'], /^Marked blocked/);
  assert.match(kinds(mk({ todo: [epic('E1', { blockedBy: ['E2'] }), task('T1', { parentId: 'E1' }), epic('E2')] }))['epic-blocker'], /^Waits on E2 to finish/);
  assert.match(kinds(mk({ todo: [epic('E1'), task('T1', { parentId: 'E1', labels: ['deploy'] })] })).held, /^Every open ticket waits for your go-ahead/);
});

test('several reasons: one detail each, ids kept apart, the first one leads the card line', () => {
  const doc = mk({ todo: [epic('E1', { blocked: true }), task('T1', { parentId: 'E1', description: 'x' }), task('T2', { parentId: 'E1', description: 'y' })] });
  const r = ready(doc, 'E1');
  assert.deepEqual(r.reasonDetails.map(d => [d.kind, d.ids]), [['blocked', []], ['no-check', ['T1']], ['no-check', ['T2']]]);
  assert.equal(plainReasonLine(r), r.reasonDetails[0].text);
});

test('promotable: only a backlog or parked epic, only its own backlog tickets, never a later bucket', () => {
  const doc = mk({
    todo: [epic('E1'), task('T1', { parentId: 'E1' }), epic('E5'), task('T5', { parentId: 'E5' })],
    backlog: [task('B1', { parentId: 'E1' }), epic('E2'), task('B2', { parentId: 'E2' }), task('B3', { parentId: 'E2' }), epic('E3', { title: 'Mixer: later' }), task('B4', { parentId: 'E3' })],
  });
  assert.deepEqual(ready(doc, 'E1').promotable, [], 'E1 has a runnable ticket: not parked');
  assert.deepEqual(ready(doc, 'E2').promotable, ['B2', 'B3']);
  assert.deepEqual(ready(doc, 'E3').promotable, []);
});

test('PRO114: emptyLaterEpics lists open later/future epics with no open non-epic ticket under them', () => {
  const doc = mk({
    todo: [
      epic('L1', { title: 'Canvas (later)' }),
      epic('L2', { title: 'Future work' }),
      epic('L3', { title: 'Audio (later)' }),
      epic('L4', { title: 'Nested (later)' }),
      epic('E1', { title: 'Plain empty epic' }),
      task('T3', { parentId: 'L3' }),
      epic('S1', { parentId: 'L4', title: 'Sub epic' }),
    ],
    backlog: [task('T2', { parentId: 'L2' })],
    done: [epic('L5', { title: 'Old (later)' }), task('T1', { parentId: 'L1', checked: true })],
  });
  assert.deepEqual(emptyLaterEpics(doc).map(r => r.id), ['L1', 'L4']);
});

test('umbrella: runnable only while one of its open subtasks is, on their top tier', () => {
  const waiting = mk({ todo: [epic('E1', { labels: ['auto'] }),
    task('U1', { parentId: 'E1', labels: ['model:sonnet'] }),
    task('S1', { parentId: 'U1', labels: ['model:opus'], waitingOn: 'Tal: merge PR' }),
    task('S2', { parentId: 'U1', blockedBy: ['S1'] })] });
  const r = ready(waiting, 'E1');
  const u = r.children.find(c => c.id === 'U1');
  assert.equal(u.runnable, false);
  assert.equal(u.why, 'its subtasks wait: S1 waiting on Tal: merge PR; S2 blocked by S1');
  assert.equal(r.ready, false);

  const free = mk({ todo: [epic('E1'),
    task('U1', { parentId: 'E1', labels: ['model:sonnet'] }),
    task('S1', { parentId: 'U1', labels: ['model:opus'] })] });
  const u2 = ready(free, 'E1').children.find(c => c.id === 'U1');
  assert.equal(u2.runnable, true);
  assert.equal(u2.model, 'opus');
});

test('AGE352: LATER_TITLE matches real bucket titles only', async () => {
  const { LATER_TITLE } = await import('../../shared/epic-ready.js');
  for (const t of ['Canvas: later', 'Canvas: later 2: mod dot colours and pick-on-canvas for every source', "Lane shapes later: Tal's findings and formula shapes",
    'Marketplace: share or sell themes, knob styles and presets (later)', 'Custom module: build your own synth in one card (future)', 'Tracker: later', 'Mod lanes: later']) {
    assert.equal(LATER_TITLE.test(t), true, t);
  }
  for (const t of ['Quality follow-ups 3: promoted from the later buckets (API-run batch)', 'Make it future proof', 'Later phases of the sync work: part 1']) {
    assert.equal(LATER_TITLE.test(t), false, t);
  }
});

test('AGE352: an epic blocker whose only runnable ticket needs computer use is a soft blocker', () => {
  const doc = mk({
    todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }), epic('B1'), task('C1', { parentId: 'B1', labels: ['computer-use'] })],
  });
  const r = ready(doc, 'E1');
  assert.equal(r.ready, true);
  assert.deepEqual(r.softBlockers, ['B1']);
  // A plain runnable ticket next to it keeps the blocker hard.
  const hard = mk({ todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }), epic('B1'), task('C1', { parentId: 'B1', labels: ['computer-use'] }), task('R1', { parentId: 'B1' })] });
  assert.deepEqual(ready(hard, 'E1').reasons, ['waits on B1']);
  // In progress: a computer-use ticket still waits on Tal (FRO2157); any other in-progress ticket keeps it hard.
  const cu = mk({ todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }), epic('B1')], 'in-progress': [task('C1', { parentId: 'B1', labels: ['computer-use'] })] });
  assert.deepEqual(ready(cu, 'E1').softBlockers, ['B1']);
  const prog = mk({ todo: [epic('E1', { blockedBy: ['B1'] }), task('T1', { parentId: 'E1' }), epic('B1')], 'in-progress': [task('C1', { parentId: 'B1' })] });
  assert.deepEqual(ready(prog, 'E1').reasons, ['waits on B1']);
});

// restart-without-progress, FRO1466 2026-12-09/10: a finished blocker's unticked pick check holds its dependant.
const PICK = 'B: Which one should it keep? Reply with one of: a, b, none.';
const pickDoc = (checks, bSection = 'done', tExtra = {}) => mk({
  'in-progress': [epic('E', { labels: ['auto'], checks }), ...(bSection === 'in-progress' ? [task('B', { parentId: 'E' })] : [])],
  todo: [task('T', { parentId: 'E', blockedBy: ['B'], ...tExtra })],
  ...(bSection === 'in-progress' ? {} : { [bSection]: [task('B', { parentId: 'E', checked: bSection === 'done' })] }),
});
const childT = doc => ready(doc, 'E').children.find(c => c.id === 'T');

test('pick check: unticked reply-pick check on the epic holds the dependant of a done blocker', () => {
  const t = childT(pickDoc([{ text: PICK, checked: false }]));
  assert.equal(t.runnable, false);
  assert.match(t.why, /B/);
  assert.match(t.why, /check 1/);
});

test('pick check: ticked check lifts the hold', () => {
  assert.equal(childT(pickDoc([{ text: PICK, checked: true }])).runnable, true);
});

test('pick check: plain QA check prefixed with the blocker id does not hold', () => {
  assert.equal(childT(pickDoc([{ text: 'B: open the panel and look at the title', checked: false }])).runnable, true);
});

test('pick check: a blocker in review also holds', () => {
  const t = childT(pickDoc([{ text: 'X: other', checked: false }, { text: PICK, checked: false }], 'review'));
  assert.equal(t.runnable, false);
  assert.match(t.why, /check 2/);
});

test('AGE399: an unticked listen check of a finished blocker holds its dependant (BAC225)', () => {
  for (const check of [{ text: 'B: Listen to the new bass and say if it is too dark.', checked: false }, { text: 'B: the bass', audio: 'b/bass.wav', checked: false }]) {
    const t = childT(pickDoc([check]));
    assert.equal(t.runnable, false, check.text);
    assert.match(t.why, /check 1/);
  }
  assert.equal(childT(pickDoc([{ text: 'B: Listen to the bass.', checked: true }])).runnable, true);
  assert.equal(childT(pickDoc([{ text: 'B: Listen to the bass.', checked: false, handedTo: 'X1' }])).runnable, true);
});

test('AGE399: ch tasks review names the dependants that wait on its pick or listen check with no ask', () => {
  const doc = mk({
    todo: [task('T1', { blockedBy: ['B'] }), task('T2', { blockedBy: ['B'], waitingOn: 'Tal: which one?' }),
      task('T3', { blockedBy: ['B'], asks: [{ n: 1, state: 'open', text: 'q' }] }), task('T4', { blockedBy: ['OTHER'] })],
    'in-progress': [task('B')],
  });
  assert.deepEqual(dependantsNeedingAsk(doc, 'B', ['Listen to the bass']), ['T1']);
  assert.deepEqual(dependantsNeedingAsk(doc, 'B', ['Which one? Reply with a or b.']), ['T1']);
  assert.deepEqual(dependantsNeedingAsk(doc, 'B', ['Open the panel and look at the title']), []);
});

test('pick check: waitingOn still wins', () => {
  const t = childT(pickDoc([{ text: PICK, checked: false }], 'done', { waitingOn: 'a reply' }));
  assert.match(t.why, /^waiting on/);
});

test('pick check: an open blocker still reads blocked by', () => {
  const t = childT(pickDoc([{ text: PICK, checked: false }], 'in-progress'));
  assert.equal(t.why, 'blocked by B');
});

test('PRO204: an open unblocks ask on the epic holds all its children, or only the ones it names', () => {
  const ask = (extra = {}) => ({ n: 2, at: '2026-12-16', text: 'Eval budget?', state: 'open', tag: 'unblocks', ...extra });
  const kids = [task('T1', { parentId: 'E1' }), task('T2', { parentId: 'E1' })];
  const all = mk({ todo: [epic('E1', { asks: [ask()] }), ...kids] });
  assert.equal(ready(all, 'E1').ready, false);
  assert.ok(ready(all, 'E1').children.every(c => !c.runnable && /E1 ask 2/.test(c.why)));
  const some = mk({ todo: [epic('E1', { asks: [ask({ details: 'Frees T1 to run the evals' })] }), ...kids] });
  const c = Object.fromEntries(ready(some, 'E1').children.map(x => [x.id, x.runnable]));
  assert.deepEqual(c, { T1: false, T2: true });
  // answered, or an ask without the tag: no hold
  for (const a of [ask({ state: 'answered' }), ask({ tag: 'merge' })]) {
    assert.equal(ready(mk({ todo: [epic('E1', { asks: [a] }), ...kids] }), 'E1').ready, true);
  }
});

test('AGE554: a filed ticket whose wording is still empty is not runnable', () => {
  const stub = task('T2', { parentId: 'E1', description: PLAIN('[[check]]') });
  const doc = mk({ todo: [epic('E1'), task('T1', { parentId: 'E1' }), stub] });
  const kid = ready(doc, 'E1').children.find(c => c.id === 'T2');
  assert.equal(kid.runnable, false);
  assert.equal(kid.why, 'not written up yet');
  assert.equal(ready(doc, 'E1').ready, true); // its siblings still run
});
