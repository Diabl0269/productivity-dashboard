#!/usr/bin/env node
/**
 * Apply the `ch tasks` commands cloud sessions file on the backup repo's cloud-inbox branch. Run by the
 * 10-minute autorun tick, so it is quiet and cheap when there is nothing new (one `git ls-remote`), never
 * runs a command twice (ledger in CH_HOME, written before the command runs) and always exits 0.
 * Once a day it also copies the tracker into the checkout, so cloud sessions read current tickets.
 *
 * Plain code, no model calls. Proposals are inbox/*.json: { opId, note, argv }.
 * Env (optional): CH_HOME, CLOUD_INBOX_DIR, CLOUD_INBOX_LOG, CH_BIN, CLOUD_INBOX_QUIET=1 (no notifications).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CH_HOME = process.env.CH_HOME || path.join(os.homedir(), '.productivity-dashboard');
const DIR = process.env.CLOUD_INBOX_DIR || path.join(CH_HOME, '.cloud-inbox');
const LOG = process.env.CLOUD_INBOX_LOG || path.join(os.homedir(), 'Library', 'Logs', 'productivity-dashboard-cloud-inbox.log');
const CH_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'index.js');
const STATE = path.join(CH_HOME, 'cloud-inbox-state.json');
const LEDGER = path.join(CH_HOME, 'cloud-inbox-applied.jsonl');
const LOCK = path.join(CH_HOME, 'cloud-inbox.lock');
const BRANCH = 'cloud-inbox';
const MIRROR_HOUR = 8;
const NOTIFY_AFTER_FAILURES = 6; // about an hour of ticks: a short network drop stays silent

const log = (msg) => {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${msg}\n`);
};

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, {
  encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...opts,
});
const git = (...args) => run('git', ['-C', DIR, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const chTasks = (argv) => {
  const env = { ...process.env, CH_HOME };
  return process.env.CH_BIN ? run(process.env.CH_BIN, ['tasks', ...argv], { env }) : run(process.execPath, [CH_CLI, 'tasks', ...argv], { env });
};

/** A Mac notification; `phone` also sends an iMessage, kept for failures. */
function notify(message, { phone = false } = {}) {
  if (process.env.CLOUD_INBOX_QUIET === '1') return;
  const osa = (script) => { try { run('osascript', ['-e', script], { timeout: 15000 }); } catch { /* best effort */ } };
  osa(`display notification ${JSON.stringify(message)} with title "Cloud inbox"`);
  if (!phone) return;
  let target = '';
  try {
    const env = fs.readFileSync(path.join(os.homedir(), '.config', 'productivity-dashboard-backup.env'), 'utf8');
    target = env.match(/^\s*IMESSAGE_TARGET\s*=\s*"?([^"\n]*)"?\s*$/m)?.[1] || '';
  } catch { /* not configured */ }
  if (target) osa(`tell application "Messages" to send ${JSON.stringify(message)} to buddy ${JSON.stringify(target)} of (service 1 whose service type is iMessage)`);
}

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const writeState = (state) => fs.writeFileSync(STATE, JSON.stringify(state) + '\n');

/** Latest ledger entry per proposal file. */
function readLedger() {
  const entries = new Map();
  let text = '';
  try { text = fs.readFileSync(LEDGER, 'utf8'); } catch { return entries; }
  for (const line of text.split('\n')) {
    try { const e = JSON.parse(line); entries.set(e.file, e); } catch { /* blank or torn line */ }
  }
  return entries;
}
const record = (entry) => fs.appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');

function takeLock() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = 0;
      try { pid = Number(fs.readFileSync(LOCK, 'utf8')); } catch { continue; }
      try { if (pid > 0) { process.kill(pid, 0); return false; } } catch (err) { if (err.code === 'EPERM') return false; }
      fs.rmSync(LOCK, { force: true }); // its owner is gone
    }
  }
  return false;
}

// The live store is tasks.json or, after `ch tasks split`, tasks.d/.
function readTasksText() {
  const index = path.join(CH_HOME, 'tasks.d', 'index.json');
  if (!fs.existsSync(index)) return fs.readFileSync(path.join(CH_HOME, 'tasks.json'), 'utf8');
  const doc = JSON.parse(fs.readFileSync(index, 'utf8'));
  doc.sections = doc.sections.map((s) => ({
    ...s,
    tasks: s.tasks.map((id) => JSON.parse(fs.readFileSync(path.join(CH_HOME, 'tasks.d', 'tickets', `${id}.json`), 'utf8'))),
  }));
  return JSON.stringify(doc, null, 2) + '\n';
}

function refreshMirror() {
  fs.writeFileSync(path.join(DIR, 'tasks.json'), readTasksText());
  const config = path.join(CH_HOME, 'config.json');
  if (fs.existsSync(config)) fs.copyFileSync(config, path.join(DIR, 'config.json'));
  const split = path.join(CH_HOME, 'tasks.d');
  fs.rmSync(path.join(DIR, 'tasks.d'), { recursive: true, force: true });
  if (fs.existsSync(path.join(split, 'index.json'))) {
    fs.cpSync(split, path.join(DIR, 'tasks.d'), { recursive: true, filter: (f) => !f.endsWith('.tmp') });
  }
}

/** Run each pending proposal at most once and file it under processed/ or failed/. */
function applyPending() {
  const inbox = path.join(DIR, 'inbox');
  const processed = path.join(inbox, 'processed');
  const failed = path.join(inbox, 'failed');
  fs.mkdirSync(processed, { recursive: true });
  fs.mkdirSync(failed, { recursive: true });

  const ledger = readLedger();
  const newIds = new Map([...ledger.values()].filter((e) => e.newId).map((e) => [e.opId, e.newId]));
  const pending = fs.readdirSync(inbox).filter((f) => f.endsWith('.json')).sort(); // opIds start with a timestamp
  if (pending.some((f) => !ledger.has(f))) chTasks(['backup']);

  let applied = 0;
  const failures = [];
  const fileAs = (file, dir, error) => {
    fs.renameSync(path.join(inbox, file), path.join(dir, file));
    if (error) fs.writeFileSync(path.join(dir, `${file}.error.txt`), error);
  };

  for (const file of pending) {
    const done = ledger.get(file);
    if (done) { // ran in an earlier tick whose push did not land: file it, never run it again
      if (done.status === 'applied') fileAs(file, processed);
      else fileAs(file, failed, done.error || 'interrupted while running; check whether it was applied before refiling');
      continue;
    }
    let opId = file;
    try {
      const proposal = JSON.parse(fs.readFileSync(path.join(inbox, file), 'utf8'));
      opId = proposal.opId || file;
      if (!Array.isArray(proposal.argv) || proposal.argv.length === 0) throw new Error('no argv array');
      // `$ref:<opId>` stands for the id an earlier proposal's `add` printed.
      const argv = proposal.argv.map((arg) => {
        if (typeof arg !== 'string' || !arg.startsWith('$ref:')) return arg;
        const id = newIds.get(arg.slice('$ref:'.length));
        if (!id) throw new Error(`unresolved ${arg}: no applied proposal printed an id for it`);
        return id;
      });
      record({ file, opId, status: 'started' });
      const out = chTasks(argv);
      const newId = /^added (\S+) to /m.exec(out)?.[1];
      if (newId) newIds.set(opId, newId);
      record({ file, opId, status: 'applied', newId });
      log(`APPLIED ${opId}: ch tasks ${argv.join(' ')} — ${proposal.note || ''}\n${out.trim()}`);
      fileAs(file, processed);
      applied++;
    } catch (e) {
      const error = String(e.stderr || e.message || e).trim();
      record({ file, opId, status: 'failed', error });
      log(`FAILED ${opId}: ${error}`);
      fileAs(file, failed, error);
      failures.push(file);
    }
  }

  if (applied) {
    try { chTasks(['lint']); } catch (e) { log(`WARN: ch tasks lint: ${String(e.stderr || e.message).trim()}`); }
  }
  return { applied, failures };
}

function tick(state) {
  if (!fs.existsSync(path.join(DIR, '.git'))) throw new Error(`no checkout at ${DIR}`);
  const remote = git('ls-remote', 'origin', `refs/heads/${BRANCH}`).split('\t')[0];
  if (!remote) throw new Error(`origin has no ${BRANCH} branch`);
  const now = new Date();
  const today = now.toDateString();
  const mirrorDue = now.getHours() >= MIRROR_HOUR && state.mirrored !== today;
  if (remote === state.seen && !mirrorDue) return;

  git('fetch', '--quiet', 'origin', BRANCH);
  const pending = git('ls-tree', '--name-only', `origin/${BRANCH}`, 'inbox/').split('\n').some((f) => f.endsWith('.json'));
  if (!pending && !mirrorDue) { state.seen = remote; return; }

  // This checkout only mirrors cloud-inbox, so dropping local changes is safe.
  git('checkout', '--quiet', '--force', BRANCH);
  git('reset', '--quiet', '--hard', `origin/${BRANCH}`);
  const { applied, failures } = pending ? applyPending() : { applied: 0, failures: [] };
  if (applied || failures.length) {
    const summary = `applied ${applied}, failed ${failures.length}${failures.length ? ` (${failures.join(', ')})` : ''}`;
    log(summary);
    notify(`cloud-inbox: ${summary}`, { phone: failures.length > 0 });
  }
  refreshMirror();
  git('add', '-A');
  if (git('status', '--porcelain').trim()) {
    git('commit', '--quiet', '-m', pending ? `cloud-inbox: applied ${applied}, failed ${failures.length} (${now.toISOString()})` : `mirror: refresh tasks.json (${now.toISOString()})`);
    git('push', '--quiet', 'origin', BRANCH);
  }
  state.seen = git('rev-parse', 'HEAD').trim();
  state.mirrored = today;
}

function main() {
  fs.mkdirSync(CH_HOME, { recursive: true });
  if (!takeLock()) return;
  const state = readState();
  try {
    tick(state);
    // A quiet good run writes no line, so without this the Automations row would stay failed on the old one.
    if (state.failures) log(`recovered after ${state.failures} failed run(s)`);
    state.failures = 0;
  } catch (e) {
    state.failures = (state.failures || 0) + 1;
    const why = String(e.stderr || e.message || e).trim();
    log(`FAILED (${state.failures} in a row): ${why}`);
    if (state.failures === NOTIFY_AFTER_FAILURES) notify(`cloud-inbox has failed ${state.failures} times in a row: ${why.slice(0, 200)}`, { phone: true });
  } finally {
    writeState(state);
    fs.rmSync(LOCK, { force: true });
  }
}

try { main(); } catch (e) { try { log(`FAILED: ${e.stack || e}`); } catch { /* nowhere to log */ } }
