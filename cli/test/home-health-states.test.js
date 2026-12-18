/**
 * AGE196: status readers for hooks and skills (hook-installed, file-exists), "not monitored" with a reason instead of
 * "unknown", the per-box health rollup of the map, the fold set behind "collapse all", and the guard that no `status`
 * of type none goes without `monitored: false` and a reason. Synthetic bakery data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStatus, readEntryStatus, joinStatus } from '../lib/automation-status.js';
import { healthState, HEALTH_STATES, summarizeHealth, unexplainedNoStatus } from '../../shared/home-config-runs.js';
import { normalizeHomeConfig } from '../../shared/home-config.js';
import { boxHealth, boxHealthWords } from '../../shared/home-box-health.js';
import { createFoldSet } from '../../shared/home-folds.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ch-health-states-'));

function bakery() {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'hooks'));
  fs.writeFileSync(path.join(dir, 'hooks', 'deny-burnt-toast.py'), '# hook\n');
  fs.writeFileSync(path.join(dir, 'hooks', 'orphan.py'), '# hook\n');
  const settings = path.join(dir, 'settings.json');
  fs.writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `python3 ${path.join(dir, 'hooks', 'deny-burnt-toast.py')}` }] }] } }));
  return { dir, settings };
}

test('hook-installed: script found and registered is ok; not registered or missing is a failure with the reason', async () => {
  const { dir, settings } = bakery();
  const ok = await readStatus({ type: 'hook-installed', path: 'hooks/deny-burnt-toast.py', settings }, { baseDir: dir });
  assert.equal(ok.ok, true);
  assert.match(ok.detail, /registered under PreToolUse/);
  assert.match(ok.detail, /last fired: not recorded/);
  assert.equal(ok.note, 'installed, last fired not recorded');
  const unregistered = await readStatus({ type: 'hook-installed', path: 'hooks/orphan.py', settings }, { baseDir: dir });
  assert.equal(unregistered.ok, false);
  assert.match(unregistered.detail, /no hook in .* runs it/);
  const missing = await readStatus({ type: 'hook-installed', path: 'hooks/gone.py', settings }, { baseDir: dir });
  assert.equal(missing.ok, false);
  assert.match(missing.detail, /script .* is missing/);
  const noSettings = await readStatus({ type: 'hook-installed', path: 'hooks/deny-burnt-toast.py', settings: path.join(dir, 'nope.json') }, { baseDir: dir });
  assert.equal(noSettings.ok, null);
  assert.match(noSettings.detail, /does not exist/);
});

test('hook-installed: a registered file that is gone is a failure; last fired comes from the log when there is one', async () => {
  const { dir, settings } = bakery();
  fs.rmSync(path.join(dir, 'hooks', 'deny-burnt-toast.py'));
  fs.mkdirSync(path.join(dir, 'repo'));
  fs.writeFileSync(path.join(dir, 'repo', 'deny-burnt-toast.py'), '#\n');
  const gone = await readStatus({ type: 'hook-installed', path: 'repo/deny-burnt-toast.py', settings }, { baseDir: dir });
  assert.equal(gone.ok, false);
  assert.match(gone.detail, /is registered, but its file .* is missing/);
  fs.writeFileSync(path.join(dir, 'hooks', 'deny-burnt-toast.py'), '#\n');
  fs.writeFileSync(path.join(dir, 'fired.log'), '[2026-12-01T08:00:00Z] blocked\n[2026-12-02T09:30:00Z] blocked\nnoise without a time\n');
  const withLog = await readStatus({ type: 'hook-installed', path: 'repo/deny-burnt-toast.py', settings, logPath: 'fired.log', logMatch: 'blocked' }, { baseDir: dir });
  assert.equal(withLog.ok, true);
  assert.equal(withLog.lastRun, '2026-12-02T09:30:00.000Z');
  assert.match(withLog.detail, /last logged 2026-12-02/);
});

test('file-exists: a present skill file is ok, a missing one fails', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '# skill\n');
  const ok = await readStatus({ type: 'file-exists', path: 'SKILL.md' }, { baseDir: dir });
  assert.equal(ok.ok, true);
  assert.equal(ok.note, 'file present');
  const gone = await readStatus({ type: 'file-exists', path: 'GONE.md' }, { baseDir: dir });
  assert.equal(gone.ok, false);
  assert.match(gone.detail, /does not exist/);
});

test('none with a reason is "not monitored" in words, never "unknown"; a real source beside it still decides', async () => {
  const r = await readStatus({ type: 'none', monitored: false, reason: 'no live status by design: console link only' });
  assert.equal(r.notMonitored, true);
  assert.match(r.detail, /no live status \(not monitored\): no live status by design/);
  const joined = joinStatus([r]);
  assert.equal(healthState(joined), 'unmonitored');
  assert.equal(HEALTH_STATES.unmonitored.label, 'not monitored');
  assert.equal(HEALTH_STATES.unmonitored.problem, false);
  assert.equal(joined.reason, 'no live status by design: console link only');
  // a "none" without a reason is still not "unknown": it says the config does not give one
  const bare = await readStatus({ type: 'none' });
  assert.match(bare.detail, /the config does not say why/);
  assert.equal(healthState(joinStatus([bare])), 'unmonitored');
  // beside a real reader, "none" is ignored
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'SKILL.md'), 'x');
  const both = await readEntryStatus({ status: [{ type: 'file-exists', path: 'SKILL.md' }, { type: 'none', monitored: false, reason: 'x' }] }, { baseDir: dir });
  assert.equal(healthState(both), 'ok');
  // what is truly unknown (a reader that cannot tell) stays "unknown"
  assert.equal(healthState(joinStatus([])), 'unknown');
  const counts = summarizeHealth([{ id: 'a', name: 'A', result: joined }]).counts;
  assert.equal(counts.unmonitored, 1);
  assert.equal(counts.unknown, 0);
});

test('the config accepts the new status types and keys, usedBy on automations and couldMerge notes, and drops bad ids', () => {
  const raw = {
    version: 1, title: 'Bakery', repos: [],
    groups: [{ id: 'kitchen', name: 'Kitchen', areas: [{ id: 'oven', name: 'Oven', parts: [{ id: 'dough', name: 'Dough' }] }] }],
    automations: [
      { id: 'hook-a', name: 'A', what: 'w', trigger: 't', kind: 'hook', usedBy: ['dough', 'nowhere'], status: { type: 'hook-installed', path: 'a.py', settings: '~/s.json', logPath: '~/l.log', logMatch: 'x' } },
      { id: 'skill-b', name: 'B', what: 'w', trigger: 't', kind: 'skill', status: { type: 'file-exists', path: 'b.md' } },
      { id: 'job-c', name: 'C', what: 'w', trigger: 't', kind: 'launchd', status: { type: 'none', monitored: false, reason: 'runs by hand' } },
    ],
    services: [{ id: 'flour', name: 'Flour', what: 'w', usedBy: ['dough'], status: { type: 'none', monitored: false, reason: 'no live status by design' } }],
    couldMerge: [{ ids: ['hook-a', 'skill-b', 'ghost'], why: 'one rule table' }, { ids: ['ghost'], why: 'x' }, 'junk'],
  };
  const { config, errors } = normalizeHomeConfig(raw);
  assert.equal(config.automations[0].status[0].type, 'hook-installed');
  assert.deepEqual(config.automations[0].usedBy, ['dough']);
  assert.equal(config.automations[2].status[0].monitored, false);
  assert.deepEqual(config.couldMerge, [{ ids: ['hook-a', 'skill-b'], why: 'one rule table' }]);
  assert.equal(errors.filter(e => /nowhere|ghost|junk|skipped/.test(e)).length, 4, errors.join('\n'));
  assert.equal(errors.filter(e => /status/.test(e)).length, 0, 'no status problem');
});

test('boxHealth: a part shows its worst state, an area and a group roll up, and unmonitored rows add no dot', () => {
  const config = { groups: [{ id: 'kitchen', areas: [{ id: 'oven', parts: [{ id: 'dough' }, { id: 'crust' }] }, { id: 'sink', parts: [] }] }] };
  const row = (id, usedBy, result, name = id) => ({ id, name, usedBy, result });
  const ok = { ok: true, late: false };
  const rows = [
    row('a', ['dough'], ok), row('b', ['dough'], { ok: false }), row('c', ['crust'], { ok: true, late: true }),
    row('d', ['sink'], { notMonitored: true }), row('e', ['sink'], { checking: true }),
  ];
  const h = boxHealth(config, rows, [row('s', ['crust'], ok)]);
  assert.equal(h.get('dough').state, 'failed');
  assert.equal(h.get('crust').state, 'late');
  assert.equal(h.get('oven').state, 'failed');
  assert.equal(h.get('kitchen').state, 'failed');
  assert.equal(h.has('sink'), false, 'nothing monitored in sink: no dot');
  assert.deepEqual(h.get('oven').counts, { failed: 1, off: 0, late: 1, ok: 2 });
  assert.match(boxHealthWords(h.get('dough')), /^Red dot: 1 failed, 1 ok\. Counted from its automations and services: b: failed; a\.$/);
  assert.equal(boxHealth(config, [row('x', ['dough'], ok)]).get('dough').state, 'ok');
  assert.equal(boxHealth(config, [row('y', ['dough'], { off: true })]).get('kitchen').state, 'off');
});

test('PRO214 boxHealthWords starts with the dot meaning and names the ok ones too, four at most', () => {
  const config = { groups: [{ id: 'kitchen', areas: [{ id: 'oven', parts: [{ id: 'dough' }] }] }] };
  const ok = { ok: true, late: false };
  const row = (name, result) => ({ id: name, name, usedBy: ['dough'], result });
  const green = boxHealth(config, ['Mixer', 'Proofer', 'Baker'].map(n => row(n, ok))).get('dough');
  assert.equal(boxHealthWords(green), 'Green dot: all 3 fine. Counted from its automations and services: Mixer; Proofer; Baker.');
  const amber = boxHealth(config, [row('Mixer', ok), row('Proofer', { ok: true, late: true })]).get('dough');
  assert.match(boxHealthWords(amber), /^Amber dot: 1 late, 1 ok\. .*: Proofer: late; Mixer\.$/);
  const off = boxHealth(config, [row('Mixer', ok), row('Fridge', { off: true })]).get('dough');
  assert.match(boxHealthWords(off), /^Red dot: 1 off, 1 ok\./);
  const many = boxHealth(config, ['A', 'B', 'C', 'D', 'E', 'F'].map(n => row(n, ok))).get('dough');
  assert.match(boxHealthWords(many), /^Green dot: all 6 fine\..*: A; B; C; D; \+2 more\.$/);
  assert.equal(boxHealthWords(undefined), '');
});

test('the fold set: one button collapses all while any is open, then expands all; a section that is gone is forgotten', () => {
  const set = createFoldSet();
  const mk = (open = true) => { const f = { open, gone: false, isOpen: () => f.open, setOpen: v => { f.open = v; }, alive: () => !f.gone }; set.add(f); return f; };
  const [a, b, c] = [mk(), mk(false), mk()];
  assert.equal(set.allLabel(), 'Collapse all');
  assert.equal(set.toggleAll(), false);
  assert.deepEqual([a.open, b.open, c.open], [false, false, false]);
  assert.equal(set.allLabel(), 'Expand all');
  assert.equal(set.toggleAll(), true);
  assert.deepEqual([a.open, b.open, c.open], [true, true, true]);
  c.gone = true;
  assert.equal(set.size(), 2);
  a.open = false; b.open = false;
  assert.equal(set.allLabel(), 'Expand all', 'a gone section does not hold the label open');
});

// Bug kind silent-disabled (a state shown with no condition named): one guard over every entry of every config.
test('guard: no status of type none goes without monitored:false and a reason', () => {
  assert.deepEqual(unexplainedNoStatus([{ id: 'ok', status: [{ type: 'none', monitored: false, reason: 'by design' }] }, { id: 'real', status: [{ type: 'mtime', path: 'x' }] }]), []);
  const bad = unexplainedNoStatus([
    { id: 'bare', status: { type: 'none' } },
    { id: 'no-reason', status: [{ type: 'none', monitored: false }] },
    { id: 'monitored-true', status: [{ type: 'none', monitored: true, reason: 'x' }] },
    { id: 'blank', status: [{ type: 'none', monitored: false, reason: '  ' }] },
  ]);
  assert.equal(bad.length, 4);
  const example = normalizeHomeConfig(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'home.config.example.json'), 'utf8'))).config;
  assert.deepEqual(unexplainedNoStatus([...example.automations, ...example.services]), []);
});

// The real suite config lives in another repo; point HOME_CONFIG_UNDER_TEST at it to run the same guard there.
test('guard: a config named by HOME_CONFIG_UNDER_TEST has no unexplained "none" status', { skip: !process.env.HOME_CONFIG_UNDER_TEST && 'set HOME_CONFIG_UNDER_TEST to a home.config.json to check it' }, () => {
  const { config, errors } = normalizeHomeConfig(JSON.parse(fs.readFileSync(process.env.HOME_CONFIG_UNDER_TEST, 'utf8')));
  assert.deepEqual(unexplainedNoStatus([...config.automations, ...config.services]), []);
  assert.deepEqual(errors.filter(e => /status|usedBy|couldMerge/.test(e)), []);
});
