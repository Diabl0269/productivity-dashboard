import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { creditsConfig, validateCreditsEdit, applyCreditsEdit, creditRuns, creditsModel, cents, serviceFor, keyCommand, SERVICE_RE, NAME_RE } from '../../shared/api-credits.js';
import routes, { readCredits, clearKeyCache, keyLookupArgv, defaultKeyLookup } from '../../server/home/api-credits-route.js';
import { homeRoutes } from '../../server/home-routes.js';

const AUTORUN = {
  maxRuns: 6,
  laneCap: 2,
  apiMode: {
    enabled: true, requireApproval: true, apiWeeklyCapUsd: 150, maxConcurrent: 2,
    accounts: [
      { name: 'account-one', keychainService: 'agentsynth-autorun-api-account-one', budgetUsd: 99.89 },
      { name: 'account-two', keychainService: 'agentsynth-autorun-api-account-two', budgetUsd: 100 },
    ],
  },
};

test('config: cap, budgets and their sum in cents (no float noise)', () => {
  const c = creditsConfig(AUTORUN);
  assert.equal(c.present, true);
  assert.equal(c.capUsd, 150);
  assert.equal(c.sumUsd, 199.89);
  assert.equal(cents(99.89 + 100), 199.89);
  assert.equal(creditsConfig({ maxRuns: 6 }).present, false);
  assert.equal(creditsConfig(null).present, false);
});

test('edit: validates non-negative numbers and known accounts', () => {
  const c = creditsConfig(AUTORUN);
  assert.deepEqual(validateCreditsEdit({ capUsd: 199.891 }, c), { ok: true, patch: { capUsd: 199.89, budgets: {} } });
  assert.equal(validateCreditsEdit({ capUsd: -1 }, c).ok, false);
  assert.equal(validateCreditsEdit({ capUsd: '10' }, c).ok, false);
  assert.equal(validateCreditsEdit({ capUsd: NaN }, c).ok, false);
  assert.equal(validateCreditsEdit({ budgets: { nobody: 5 } }, c).ok, false);
  assert.equal(validateCreditsEdit({}, c).ok, false);
  assert.equal(validateCreditsEdit({ capUsd: 0 }, c).ok, true);
  assert.equal(validateCreditsEdit({ capUsd: 5 }, creditsConfig({})).ok, false);
});

test('edit: only the cap and named budgets change; every other key is kept', () => {
  const out = applyCreditsEdit(AUTORUN, { capUsd: 120, budgets: { 'account-two': 80 } });
  assert.equal(out.apiMode.apiWeeklyCapUsd, 120);
  assert.equal(out.apiMode.accounts[1].budgetUsd, 80);
  assert.equal(out.apiMode.accounts[0].budgetUsd, 99.89);
  assert.equal(out.apiMode.accounts[1].keychainService, 'agentsynth-autorun-api-account-two');
  assert.equal(out.apiMode.requireApproval, true);
  assert.equal(out.maxRuns, 6);
  assert.equal(out.laneCap, 2);
  assert.equal(AUTORUN.apiMode.apiWeeklyCapUsd, 150, 'the input is not changed');
  const capOnly = applyCreditsEdit(AUTORUN, { capUsd: 10, budgets: {} });
  assert.deepEqual(capOnly.apiMode.accounts, AUTORUN.apiMode.accounts, 'a cap edit never rewrites budgets');
});

test('runs: tickets, live from autorun records first, spend from metrics or the reserve', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const ledger = { runs: [
    { id: 'aaaa1111', epic: 'AGE1', account: 'account-two', name: 'Autorun AGE1', startedAt: now - 3600e3, sessionId: 's-1' },
    { id: 'bbbb2222', epic: 'FRO2', account: 'account-one', startedAt: now - 7200e3, sessionId: 's-2' },
    { id: 'cccc3333', epic: 'FRO3', startedAt: now - 100e3, sessionId: 's-3' },
  ] };
  const records = { AGE1: { id: 'aaaa1111', sessionId: 's-1', children: ['AGE5'] }, FRO2: { id: 'bbbb2222', children: ['FRO7'], endedAt: now - 600e3 } };
  const rows = creditRuns({ ledger, records, batches: { aaaa1111: ['AGE5', 'AGE6'] }, costs: new Map([['s-1', 3.456]]), transcriptAt: new Map([['s-3', now - 60e3]]), now });
  assert.deepEqual(rows.map(r => r.id), ['cccc3333', 'aaaa1111', 'bbbb2222'], 'newest first');
  const [c, a, b] = rows;
  assert.deepEqual(a.tickets, ['AGE1', 'AGE5', 'AGE6']);
  assert.equal(a.live, true);
  assert.equal(a.spentUsd, 3.46);
  assert.equal(a.counted, true);
  assert.equal(a.attach, 'claude attach aaaa1111');
  assert.equal(a.name, 'Autorun AGE1');
  assert.equal(b.live, false);
  assert.equal(b.endedAt, now - 600e3);
  assert.deepEqual(b.tickets, ['FRO2', 'FRO7']);
  assert.equal(b.counted, false);
  assert.equal(b.spentUsd, 5);
  assert.equal(c.live, true, 'no record: a transcript written in the last 20 minutes is live');
  assert.equal(c.liveFrom, 'transcript');
});

test('runs: the ledger status decides working, finished or ended; no status falls back (AGE292)', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const at = new Date(now - 60e3).toISOString();
  const ledger = { runs: [
    { id: 'w1', epic: 'AGE1', startedAt: now - 5, status: 'working', statusAt: at },
    { id: 'f1', epic: 'AGE2', startedAt: now - 4, status: 'finished', statusAt: at },
    { id: 'e1', epic: 'AGE3', startedAt: now - 3, status: 'ended', statusAt: at },
    { id: 'o1', epic: 'AGE4', startedAt: now - 2, sessionId: 's-o' },
  ] };
  // records say all are still open and the transcript is fresh: the status wins; the old run (no status) keeps the old rule
  const records = { AGE1: { id: 'w1' }, AGE2: { id: 'f1' }, AGE3: { id: 'e1' }, AGE4: { id: 'o1' } };
  const rows = Object.fromEntries(creditRuns({ ledger, records, transcriptAt: new Map([['s-o', now - 60e3]]), now }).map(r => [r.id, r]));
  assert.deepEqual([rows.w1.state, rows.w1.live], ['working', true]);
  assert.deepEqual([rows.f1.state, rows.f1.live], ['finished', false]);
  assert.deepEqual([rows.e1.state, rows.e1.live, rows.e1.endedAt], ['ended', false, now - 60e3]);
  assert.deepEqual([rows.o1.state, rows.o1.live, rows.o1.liveFrom], ['working', true, 'autorun record']);
  assert.equal(creditsModel({ autorunRaw: AUTORUN, ledger, records, now }).live, 2, 'the header counts working runs');
});

test('model: autorun read the cap; a dry account; the cap matches the budgets', () => {
  const ledger = { runs: [], at: '2026-11-29T10:11:59.246Z', weeklyCapUsd: 150, spentWeekUsd: 12.5, weekLeftUsd: 137.5,
    accounts: [{ name: 'account-one', budgetUsd: 99.89, spentUsd: 12.5, leftUsd: 87.39 }, { name: 'account-two', budgetUsd: 100, spentUsd: 0, leftUsd: 0, dry: true }] };
  const m = creditsModel({ autorunRaw: AUTORUN, ledger });
  assert.equal(m.autorunRead.current, true);
  assert.equal(m.capMatchesBudgets, false);
  assert.equal(m.accounts[1].dry, true);
  assert.equal(m.accounts[0].leftUsd, 87.39);
  const changed = creditsModel({ autorunRaw: applyCreditsEdit(AUTORUN, { capUsd: 199.89, budgets: {} }), ledger });
  assert.equal(changed.capMatchesBudgets, true);
  assert.equal(changed.autorunRead.current, false, 'saved but not read by autorun yet');
});

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-credits-'));
  const stateDir = path.join(dir, 'state');
  const projectsDir = path.join(dir, 'projects');
  fs.mkdirSync(stateDir);
  fs.mkdirSync(path.join(projectsDir, 'p'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'metrics'));
  fs.writeFileSync(path.join(dir, 'autorun.json'), JSON.stringify(AUTORUN));
  fs.writeFileSync(path.join(stateDir, 'api-mode.json'), JSON.stringify({ runs: [{ id: 'aaaa1111', epic: 'AGE1', account: 'account-two', startedAt: Date.now() - 60e3, sessionId: 'sess-1' }] }));
  fs.writeFileSync(path.join(dir, 'metrics', 'sessions.jsonl'), `${JSON.stringify({ sessionId: 'other', costUSD: 9 })}\n${JSON.stringify({ sessionId: 'sess-1', costUSD: 1.5 })}\n{cut`);
  fs.writeFileSync(path.join(projectsDir, 'p', 'sess-1.jsonl'), '{}\n');
  return { dir, stateDir, projectsDir };
}

const [getRoute, putRoute] = routes;
const noKeys = () => false;
const put = (body, deps, type = 'application/json') => putRoute.handle({ req: { headers: { 'content-type': type } }, deps: { ...deps, readBody: async () => JSON.stringify(body) } });

test('route: listed in the Home route table', () => {
  const paths = homeRoutes().filter(r => r.path === '/api/home/api-credits').map(r => r.method).sort();
  assert.deepEqual(paths, ['GET', 'PUT']);
});

test('route: GET reads the config, ledger, metrics and transcripts', () => {
  const { dir, stateDir, projectsDir } = setup();
  const out = readCredits({ dataRoot: dir, stateDir, projectsDir, keyLookup: noKeys });
  assert.equal(out.capUsd, 150);
  assert.equal(out.runs.length, 1);
  assert.equal(out.runs[0].spentUsd, 1.5);
  assert.equal(out.runs[0].live, true);
  const viaRoute = getRoute.handle({ deps: { dataRoot: dir, apiCredits: { stateDir, projectsDir, keyLookup: noKeys } } });
  assert.equal(viaRoute.body.runs[0].id, 'aaaa1111');
});

test('route: PUT writes autorun.json keeping every other key; bad input changes nothing', async () => {
  const { dir, stateDir, projectsDir } = setup();
  const deps = { dataRoot: dir, apiCredits: { stateDir, projectsDir, keyLookup: noKeys } };
  const file = path.join(dir, 'autorun.json');
  const out = await put({ capUsd: 199.89 }, deps);
  assert.equal(out.body.capUsd, 199.89);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.apiMode.apiWeeklyCapUsd, 199.89);
  assert.deepEqual(saved.apiMode.accounts, AUTORUN.apiMode.accounts);
  assert.equal(saved.laneCap, 2);
  const before = fs.readFileSync(file, 'utf8');
  await assert.rejects(put({ capUsd: -5 }, deps), e => e.status === 400);
  await assert.rejects(put({ budgets: { nobody: 1 } }, deps), e => e.status === 400);
  await assert.rejects(put({ capUsd: 5 }, deps, 'text/plain'), e => e.status === 415);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  await put({ budgets: { 'account-two': 120 } }, deps);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).apiMode.accounts[1].budgetUsd, 120);
  assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')).length, 0);
});

test('edit: the API switch and the reserve per run (PRO172) change only their own keys', () => {
  const c = creditsConfig(AUTORUN);
  assert.deepEqual(validateCreditsEdit({ enabled: false }, c), { ok: true, patch: { enabled: false, budgets: {} } });
  assert.equal(validateCreditsEdit({ enabled: 'no' }, c).ok, false);
  assert.equal(validateCreditsEdit({ reserveUsd: -1 }, c).ok, false);
  for (const bad of [0, 1.5, 21, '2', null]) assert.equal(validateCreditsEdit({ maxConcurrent: bad }, c).ok, false, `maxConcurrent ${bad}`);
  assert.equal(validateCreditsEdit({ maxConcurrent: 3 }, c).ok, true);
  const out = applyCreditsEdit(AUTORUN, { enabled: false, reserveUsd: 7.5, maxConcurrent: 3, budgets: {} });
  assert.equal(out.apiMode.maxConcurrent, 3);
  assert.equal(out.apiMode.requireApproval, true, 'the approval gate is never touched');
  assert.equal(out.apiMode.enabled, false);
  assert.equal(out.apiMode.unmatchedReserveUsd, 7.5);
  assert.equal(out.apiMode.apiWeeklyCapUsd, 150);
  assert.deepEqual(out.apiMode.accounts, AUTORUN.apiMode.accounts);
  assert.equal(creditsModel({ autorunRaw: out, ledger: {}, records: {}, batches: {}, costs: new Map(), transcriptAt: new Map() }).reserveUsd, 7.5);
});

// ===== PRO178: add and remove accounts, the key command =====

const cfg = () => creditsConfig(AUTORUN);

test('accounts: serviceFor reuses the prefix the accounts use, else the default', () => {
  assert.equal(serviceFor('account-three', cfg().accounts), 'agentsynth-autorun-api-account-three');
  const other = [{ name: 'account-one', keychainService: 'team-keys.account-one' }];
  assert.equal(serviceFor('account-three', other), 'team-keys.account-three');
  const odd = [{ name: 'account-one', keychainService: 'example-service-one' }];
  assert.equal(serviceFor('account-three', odd), 'agentsynth-autorun-api-account-three');
  assert.equal(serviceFor('x', []), 'agentsynth-autorun-api-x');
});

test('accounts: keyCommand ends in a bare -w and is null for names or services the dispatcher would drop', () => {
  const c = keyCommand({ name: 'account-three', keychainService: 'svc.three' });
  assert.equal(c, 'security add-generic-password -U -a account-three -s svc.three -w');
  assert.ok(c.endsWith(' -w'));
  assert.equal(keyCommand({ name: 'bad name', keychainService: 'svc' }), null);
  assert.equal(keyCommand({ name: 'ok', keychainService: 'bad svc; rm' }), null);
  assert.equal(keyCommand({ name: 'ok' }), null);
  assert.ok(SERVICE_RE.test('a.b_c@d-e') && !SERVICE_RE.test('a b') && !NAME_RE.test('x'.repeat(41)) && NAME_RE.test('x'.repeat(40)));
});

test('accounts: validate add', () => {
  const ok = validateCreditsEdit({ addAccount: { name: 'account-three', budgetUsd: 25.5 } }, cfg());
  assert.deepEqual(ok, { ok: true, patch: { budgets: {}, addAccount: { name: 'account-three', budgetUsd: 25.5, keychainService: 'agentsynth-autorun-api-account-three' } } });
  assert.equal(validateCreditsEdit({ addAccount: { name: 'account-three' } }, cfg()).patch.addAccount.budgetUsd, 0);
  const withOthers = validateCreditsEdit({ capUsd: 10, addAccount: { name: 'account-three' } }, cfg());
  assert.equal(withOthers.ok, true);
  assert.equal(withOthers.patch.capUsd, 10);
  const err = body => validateCreditsEdit({ addAccount: body }, cfg());
  assert.match(err({ name: 'bad name' }).error, /letters, digits and \. _ @ - only \(up to 40\)/);
  assert.equal(err({ name: '' }).ok, false);
  assert.equal(err({ name: 'x'.repeat(41) }).ok, false);
  assert.match(err({ name: 'account-one' }).error, /already/);
  assert.equal(err({ name: 'Account-One' }).ok, true, 'case-sensitive');
  assert.equal(err({ name: 'a', keychainService: 'has space' }).ok, false);
  assert.equal(err({ name: 'a', budgetUsd: -1 }).ok, false);
  assert.equal(err({ name: 'a', budgetUsd: '5' }).ok, false);
  assert.equal(err({ name: 'a', at: 3 }).ok, false);
  assert.equal(err({ name: 'a', at: -1 }).ok, false);
  assert.equal(err({ name: 'a', at: 1.5 }).ok, false);
  assert.equal(err({ name: 'a', at: 2 }).ok, true);
  assert.equal(validateCreditsEdit({ addAccount: 'a' }, cfg()).ok, false);
});

test('accounts: validate remove, never the last account', () => {
  assert.deepEqual(validateCreditsEdit({ removeAccount: 'account-two' }, cfg()), { ok: true, patch: { budgets: {}, removeAccount: 'account-two' } });
  assert.equal(validateCreditsEdit({ removeAccount: 'nobody' }, cfg()).ok, false);
  const one = creditsConfig({ apiMode: { accounts: [{ name: 'only', keychainService: 'svc', budgetUsd: 1 }] } });
  assert.equal(validateCreditsEdit({ removeAccount: 'only' }, one).error, 'Keep at least one account; turn API credits off instead.');
  assert.equal(validateCreditsEdit({ removeAccount: 'a', addAccount: { name: 'b' } }, cfg()).ok, false);
});

test('accounts: apply adds, removes and re-inserts at an index; other keys and order kept', () => {
  const added = applyCreditsEdit(AUTORUN, validateCreditsEdit({ addAccount: { name: 'account-three', budgetUsd: 10 } }, cfg()).patch);
  assert.deepEqual(added.apiMode.accounts.map(a => a.name), ['account-one', 'account-two', 'account-three']);
  assert.deepEqual(added.apiMode.accounts[2], { name: 'account-three', keychainService: 'agentsynth-autorun-api-account-three', budgetUsd: 10 });
  assert.equal(added.laneCap, 2);
  assert.equal(added.apiMode.requireApproval, true);
  const removed = applyCreditsEdit(added, validateCreditsEdit({ removeAccount: 'account-one' }, creditsConfig(added)).patch);
  assert.deepEqual(removed.apiMode.accounts.map(a => a.name), ['account-two', 'account-three']);
  const back = applyCreditsEdit(removed, validateCreditsEdit({ addAccount: { name: 'account-one', budgetUsd: 99.89, keychainService: 'agentsynth-autorun-api-account-one', at: 0 } }, creditsConfig(removed)).patch);
  assert.deepEqual(back.apiMode.accounts, added.apiMode.accounts);
  assert.deepEqual(AUTORUN.apiMode.accounts.map(a => a.name), ['account-one', 'account-two'], 'the input is not changed');
});

test('accounts: the model carries keyStored and keyCommand, nothing else key-shaped', () => {
  const keys = new Map([['agentsynth-autorun-api-account-one', true], ['agentsynth-autorun-api-account-two', false]]);
  const m = creditsModel({ autorunRaw: AUTORUN, ledger: {}, keys });
  assert.equal(m.accounts[0].keyStored, true);
  assert.equal(m.accounts[1].keyStored, false);
  assert.equal(m.accounts[1].keyCommand, 'security add-generic-password -U -a account-two -s agentsynth-autorun-api-account-two -w');
  assert.equal(creditsModel({ autorunRaw: AUTORUN, ledger: {} }).accounts[0].keyStored, null, 'unknown without a lookup');
  assert.deepEqual(Object.keys(m.accounts[0]).sort(), ['budgetUsd', 'dry', 'keyCommand', 'keyStored', 'keychainService', 'leftUsd', 'name', 'spentUsd']);
});

test('route: the keychain lookup never asks for the key (-w), bad services never reach exec, results are cached', () => {
  assert.deepEqual(keyLookupArgv('svc'), ['find-generic-password', '-s', 'svc']);
  assert.ok(!keyLookupArgv('svc').includes('-w'));
  assert.equal(defaultKeyLookup('bad service; rm -rf /'), false);
  const { dir, stateDir, projectsDir } = setup();
  clearKeyCache();
  const asked = [];
  const keyLookup = (s) => { asked.push(s); return s.endsWith('one'); };
  const m = readCredits({ dataRoot: dir, stateDir, projectsDir, keyLookup });
  assert.deepEqual(m.accounts.map(a => a.keyStored), [true, false]);
  readCredits({ dataRoot: dir, stateDir, projectsDir, keyLookup });
  assert.equal(asked.length, 2, 'the second read comes from the 10 s cache');
  clearKeyCache();
  const bad = { apiMode: { accounts: [{ name: 'x', keychainService: 'bad svc', budgetUsd: 1 }] } };
  fs.writeFileSync(path.join(dir, 'autorun.json'), JSON.stringify(bad));
  const none = [];
  const r = readCredits({ dataRoot: dir, stateDir, projectsDir, keyLookup: s => { none.push(s); return true; } });
  assert.deepEqual(none, []);
  assert.equal(r.accounts[0].keyCommand, null);
  clearKeyCache();
});

test('route: PUT add then GET shows it; remove and Undo put it back in place', async () => {
  const { dir, stateDir, projectsDir } = setup();
  clearKeyCache();
  const deps = { dataRoot: dir, apiCredits: { stateDir, projectsDir, keyLookup: noKeys } };
  const out = await put({ addAccount: { name: 'account-three', budgetUsd: 5 } }, deps);
  assert.deepEqual(out.body.accounts.map(a => a.name), ['account-one', 'account-two', 'account-three']);
  assert.equal(getRoute.handle({ deps }).body.accounts[2].keyStored, false);
  await assert.rejects(put({ addAccount: { name: 'account-three' } }, deps), e => e.status === 400);
  await put({ removeAccount: 'account-one' }, deps);
  const back = await put({ addAccount: { name: 'account-one', budgetUsd: 99.89, keychainService: 'agentsynth-autorun-api-account-one', at: 0 } }, deps);
  assert.deepEqual(back.body.accounts.map(a => a.name), ['account-one', 'account-two', 'account-three']);
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'autorun.json'), 'utf8'));
  assert.equal(file.laneCap, 2);
  assert.ok(!JSON.stringify(back.body, (k, v) => (/secret|password|^key$|^token$/i.test(k) ? 'LEAK' : v)).includes('LEAK'), 'no key-like field names');
  clearKeyCache();
});
