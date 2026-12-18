/**
 * AGE208: each row of How it runs opens to its full details and files, and its edit controls fit its type: a skill has no
 * schedule, a scheduled job has schedule and run settings, a service edits its own facts. Synthetic bakery data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runType, editControls, runDetails, runSources, validateServiceEdit } from '../../shared/home-run-details.js';
import serviceRoute from '../../server/home/service-edit-route.js';
import automationRoute from '../../server/home/automation-edit-route.js';

test('runType and editControls: job has schedule and runtime, skill and hook only a description, service its own facts', () => {
  const job = { id: 'bake', kind: 'launchd' };
  const skill = { id: 'knead', kind: 'skill' };
  const hook = { id: 'no-burnt-toast', kind: 'hook' };
  const ci = { id: 'ci', kind: 'ci' };
  assert.deepEqual(['automations', 'automations', 'automations', 'automations', 'services'].map((k, i) => runType(k, [job, skill, hook, ci, {}][i])), ['job', 'skill', 'automation', 'automation', 'service']);
  assert.deepEqual(editControls('automations', job), { type: 'job', description: true, schedule: true, runtime: true, service: false });
  for (const e of [skill, hook, ci]) {
    const c = editControls('automations', e);
    assert.equal(c.schedule, false, `${e.kind}: no schedule controls`);
    assert.equal(c.runtime, false);
    assert.equal(c.description, true);
  }
  assert.deepEqual(editControls('services', {}), { type: 'service', description: true, schedule: false, runtime: false, service: true });
});

test('runDetails and runSources: every fact and every file behind a row, no duplicates', () => {
  const hook = {
    id: 'no-burnt-toast', kind: 'hook', group: 'Hooks', trigger: 'before every shell command', usedBy: ['dough'], docs: 'pages/oven.md',
    status: [{ type: 'hook-installed', path: '../../scripts/hooks/no-burnt-toast.py', logPath: '~/.bakery/hook.log' }, { type: 'none', monitored: false, reason: 'by design' }],
  };
  const d = Object.fromEntries(runDetails('automations', hook, new Map([['dough', 'Dough']])).map(x => [x.label, x.value]));
  assert.equal(d.Type, 'hook');
  assert.equal(d['Used by'], 'Dough');
  assert.equal(d.Runs, 'before every shell command');
  const m = runSources('automations', hook);
  assert.deepEqual(m.sources.map(x => x.type), ['hook-installed', 'none']);
  assert.deepEqual(m.sources[0].files.map(f => f.path), ['../../scripts/hooks/no-burnt-toast.py', '~/.claude/settings.json', '~/.bakery/hook.log']);
  assert.deepEqual(m.files.map(f => f.path), ['pages/oven.md']);
  const job = { id: 'bake', kind: 'launchd', run: { skill: 'bake-daily', runner: '~/run.sh' }, status: [{ type: 'launchctl', label: 'com.bakery.bake' }], files: ['notes/bake.md', 'notes/bake.md'] };
  assert.deepEqual(runSources('automations', job).files.map(f => f.path), ['.agents/skills/bake-daily/SKILL.md', '~/run.sh', 'notes/bake.md']);
  const svc = runDetails('services', { id: 'flour', usedBy: [], account: 'baker', plan: 'starter', cost: '$5' });
  assert.deepEqual(svc.map(x => x.label), ['Type', 'Id', 'Account', 'Plan', 'Cost']);
});

test('validateServiceEdit: only its own fields, https console, no control characters, empty clears', () => {
  assert.deepEqual(validateServiceEdit({ id: 'x', console: 'https://flour.example/admin', plan: '' }), { patch: { console: 'https://flour.example/admin', plan: '' }, errors: [] });
  assert.match(validateServiceEdit({ id: 'x', schedule: {} }).errors.join(), /Unknown fields: schedule/);
  assert.match(validateServiceEdit({ id: 'x', console: 'http://flour.example' }).errors.join(), /https/);
  assert.match(validateServiceEdit({ id: 'x', console: 'https://u@flour.example' }).errors.join(), /https/);
  assert.match(validateServiceEdit({ id: 'x', description: '  ' }).errors.join(), /not be empty/);
  assert.match(validateServiceEdit({ id: 'x', account: 'a\u0001b' }).errors.join(), /not allowed/);
  assert.match(validateServiceEdit({ id: 'x' }).errors.join(), /Nothing to change/);
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-details-'));
  const home = path.join(dir, 'home.config.json');
  fs.writeFileSync(home, JSON.stringify({
    version: 1, $comment: 'keep', title: 'Bakery', groups: [],
    automations: [
      { id: 'knead', name: 'Knead', what: 'old', kind: 'skill', trigger: 'by hand', status: [] },
      { id: 'bake', name: 'Bake', what: 'old', kind: 'launchd', trigger: 'daily', status: [] },
    ],
    services: [{ id: 'flour', name: 'Flour', what: 'old', console: 'https://flour.example/', account: 'baker', status: [] }],
  }));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ home: { bakery: home } }));
  return { dir, home };
}
const put = (route, name, body, deps) => route.handle({
  req: { headers: { 'content-type': 'application/json' } },
  url: new URL(`http://local/api/home/${name}?project=bakery`),
  deps: { ...deps, readBody: async () => JSON.stringify(body) },
});

test('service edit route: saves its own facts, keeps every other key, an empty value removes the key', async () => {
  const { dir, home } = setup();
  const out = await put(serviceRoute, 'service', { id: 'flour', description: 'New words', plan: 'pro', account: '', console: 'https://flour.example/new' }, { dataRoot: dir });
  const saved = JSON.parse(fs.readFileSync(home, 'utf8'));
  assert.equal(saved.$comment, 'keep');
  assert.deepEqual(saved.services[0], { id: 'flour', name: 'Flour', what: 'New words', console: 'https://flour.example/new', status: [], plan: 'pro' });
  assert.equal(out.body.service.plan, 'pro');
  await assert.rejects(() => put(serviceRoute, 'service', { id: 'flour', schedule: { hour: 1 } }, { dataRoot: dir }), /Unknown fields/);
  await assert.rejects(() => put(serviceRoute, 'service', { id: 'ghost', plan: 'x' }, { dataRoot: dir }), /No service "ghost"/);
});

test('automation edit route: a skill saves its description but refuses schedule and run settings', async () => {
  const { dir, home } = setup();
  await put(automationRoute, 'automation', { id: 'knead', description: 'Kneads by hand' }, { dataRoot: dir, root: process.cwd() });
  assert.equal(JSON.parse(fs.readFileSync(home, 'utf8')).automations[0].what, 'Kneads by hand');
  const before = fs.readFileSync(home, 'utf8');
  await assert.rejects(() => put(automationRoute, 'automation', { id: 'knead', schedule: { hour: 7, minute: 0, weekdays: [1] } }, { dataRoot: dir, root: process.cwd() }), /Only scheduled/);
  assert.equal(fs.readFileSync(home, 'utf8'), before);
});

// The edit dialog must branch on editControls so a skill never shows schedule fields (the dialog needs a browser to run).
test('the edit dialog builds schedule and run fields only behind editControls().runtime', () => {
  const src = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../../dashboard/js/home-automation-editor.js'), 'utf8');
  assert.match(src, /editControls\('automations', entry\)/);
  assert.match(src, /if \(controls\.runtime\) \{\s*form\.append\(\s*field\('Schedule'/);
});

test('PRO186: a named status source is listed under its own name with its own file labels', () => {
  const e = { id: 'guards', kind: 'hook', status: [{ type: 'file-exists', path: 'a.sh', name: 'Toast guard' }, { type: 'file-exists', path: 'b.sh' }] };
  const m = runSources('automations', e, { sources: [{ type: 'file-exists', name: 'Toast guard', ok: true, detail: 'a.sh found' }, { type: 'file-exists', ok: true, detail: 'b.sh found' }] });
  assert.deepEqual(m.sources.map(s => s.name), ['Toast guard', 'file-exists']);
  assert.match(m.sources[0].state, /a\.sh found/);
  assert.deepEqual(m.sources.map(s => s.files.map(f => f.label)), [['File'], ['File']]);
  assert.deepEqual(m.files, []);
});

// PRO215 (bug kind: repeated-facts): a fixture shaped like the suite config, one automation with many guards sharing a settings
// file, a CI row with several workflows, a single-source row, a skill with a runner and a service.
const guard = n => ({ type: 'hook-installed', name: `Guard ${n}`, path: `scripts/hooks/guard-${n}.py`, logPath: `~/.bakery/guard-${n}.log` });
const SUITE = {
  automations: [
    { id: 'command-guards', name: 'Command guards', kind: 'hook', status: Array.from({ length: 11 }, (_, i) => guard(i + 1)), docs: 'pages/guards.md', files: ['scripts/hooks/guard-1.py', 'notes/guards.md'] },
    { id: 'ci-app-pr-checks', name: 'App PR checks', kind: 'ci', status: ['build', 'lint', 'test'].map(w => ({ type: 'github-workflow', name: `Check ${w}`, repo: 'bakery/app', workflow: `${w}.yml`, maxAgeMin: 60 })) },
    { id: 'bake', name: 'Bake', kind: 'launchd', run: { skill: 'bake-daily', runner: '~/run.sh' }, status: [{ type: 'launchctl', label: 'com.bakery.bake' }, { type: 'mtime', path: '~/.bakery/bake.log' }], docs: 'pages/bake.md' },
    { id: 'knead', name: 'Knead', kind: 'skill', status: [{ type: 'file-exists', path: 'skills/knead.md' }] },
    { id: 'rest', name: 'Rest', kind: 'inside', status: [{ type: 'none', monitored: false, reason: 'by design' }] },
  ],
  services: [{ id: 'flour', name: 'Flour', usedBy: ['bake'], account: 'baker', plan: 'starter', cost: '$5', status: [{ type: 'json-file', path: '~/.bakery/flour.json', name: 'Stock' }, { type: 'url', url: 'https://flour.example/status' }] }],
};

test('PRO215: every status source name and path appears in exactly one place of an opened row', () => {
  for (const kind of ['automations', 'services']) {
    for (const entry of SUITE[kind]) {
      const res = { sources: entry.status.map(s => ({ type: s.type, ...(s.name ? { name: s.name } : {}), ok: true, detail: 'fine' })) };
      const m = runSources(kind, entry, res, new Map([['bake', 'Bake']]));
      assert.equal(m.sources.length, entry.status.length, `${entry.id}: one item per source`);
      for (const s of entry.status.filter(x => x.name)) assert.equal(m.sources.filter(x => x.name === s.name).length, 1, `${entry.id}: ${s.name} once`);
      const places = [...m.sources.flatMap(s => s.files.map(f => f.path)), ...m.files.map(f => f.path)];
      assert.equal(new Set(places).size, places.length, `${entry.id}: no path twice (${places.join(', ')})`);
      const wanted = new Set([...entry.status.flatMap(s => [s.path, s.logPath, s.settings, s.type === 'hook-installed' && !s.settings ? '~/.claude/settings.json' : null]), entry.docs, ...(entry.files || []), entry.run?.runner].filter(Boolean));
      for (const p of wanted) assert.ok(places.includes(p), `${entry.id}: ${p} still shown`);
      const facts = m.facts.map(f => f.label);
      assert.ok(!facts.includes('Status source'), `${entry.id}: facts do not repeat sources`);
    }
  }
  const guards = runSources('automations', SUITE.automations[0]);
  assert.deepEqual(guards.files.filter(f => f.path === '~/.claude/settings.json').length, 1, 'the shared settings file is listed once');
  assert.ok(guards.sources.every(s => !s.files.some(f => f.path === '~/.claude/settings.json')));
});

test('PRO215: the opened row draws sources as one list and folds with the same motion', () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '../..');
  const src = fs.readFileSync(path.join(root, 'dashboard/js/home-runs-list.js'), 'utf8');
  assert.match(src, /runSources\(kind, e, res/);
  assert.doesNotMatch(src, /sourceLine|runFiles|last run \$\{new Date/);
  const css = fs.readFileSync(path.join(root, 'dashboard/styles/home-runs.css'), 'utf8');
  assert.match(css, /\.hr-fold \{ display: grid; grid-template-rows: 0fr; transition: grid-template-rows 180ms var\(--stagger-ease\); \}/);
  assert.match(css, /\.hr-fold\[data-open="true"\] \{ grid-template-rows: 1fr; \}/);
});
