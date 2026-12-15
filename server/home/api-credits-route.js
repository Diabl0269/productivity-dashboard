/**
 * The Home Overview "API credits" card (AGE290):
 *   GET /api/home/api-credits -> shared/api-credits.js creditsModel(): the weekly cap and account budgets from
 *       $CH_HOME/autorun.json `apiMode`, what autorun last read, and every run the dispatcher started on API credits
 *       (its ledger api-mode.json, run records epic-runs.json and batches runs.json in the autorun state folder),
 *       each with its spend from the tracker's metrics (metrics/sessions.jsonl) and live or ended.
 *   PUT /api/home/api-credits { enabled?, capUsd?, reserveUsd?, maxConcurrent?, budgets?: { <account>: usd },
 *       addAccount?: { name, budgetUsd?, keychainService?, at? }, removeAccount?: <name> } -> the same answer after saving.
 *       Only those values change in autorun.json (atomic write, read again right before it); every other key is kept.
 *       The global Host/Origin/token gate (server/local-auth.js) guards this PUT.
 * Each account row says whether its keychain key exists (PRO178): `/usr/bin/security find-generic-password -s <service>`
 * (attributes only, never `-w`, so a key is never read), cached 10 s per service. A key is never returned, logged or
 * written here. deps.apiCredits.keyLookup(service) -> boolean replaces the lookup (tests); the env var CH_API_KEYS_FAKE
 * (comma-separated services that "exist") does the same for the e2e server.
 * A missing file is an empty part, never an error. Autorun reads autorun.json fresh on each tick.
 */

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { autorunStateDir } from '../../cli/lib/next-start-inputs.js';
import { defaultProjectsDir } from '../../cli/lib/running-inputs.js';
import { creditsConfig, creditsModel, SERVICE_RE, validateCreditsEdit, applyCreditsEdit } from '../../shared/api-credits.js';

const MAX_BODY = 8 * 1024;

function fail(status, message) { return Object.assign(new Error(message), { status }); }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

/** sessionId -> costUSD of the metrics rows for the given sessions (lines filtered by id before parsing). */
function sessionCosts(dataRoot, ids) {
  const out = new Map();
  if (!ids.length) return out;
  let text = '';
  try { text = fs.readFileSync(path.join(dataRoot, 'metrics', 'sessions.jsonl'), 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    if (!line || !ids.some(id => line.includes(id))) continue;
    try {
      const row = JSON.parse(line);
      if (ids.includes(row.sessionId) && Number.isFinite(row.costUSD)) out.set(row.sessionId, row.costUSD);
    } catch { /* a cut-off line */ }
  }
  return out;
}

/** sessionId -> mtime of its transcript (<projects>/<project>/<sessionId>.jsonl), for runs autorun no longer records. */
function transcriptTimes(projectsDir, ids) {
  const out = new Map();
  if (!ids.length) return out;
  let projects = [];
  try { projects = fs.readdirSync(projectsDir); } catch { return out; }
  for (const id of ids) {
    if (!/^[A-Za-z0-9-]+$/.test(id)) continue;
    for (const p of projects) {
      try { out.set(id, fs.statSync(path.join(projectsDir, p, `${id}.jsonl`)).mtimeMs); break; } catch { /* not this project */ }
    }
  }
  return out;
}

const KEY_TTL_MS = 10e3;
const keyCache = new Map(); // service -> { at, found }
export function clearKeyCache() { keyCache.clear(); }

/** The argv for the keychain lookup: attributes only. Never `-w` (that would print the key). */
export function keyLookupArgv(service) { return ['find-generic-password', '-s', service]; }

/** Does the keychain hold an item for `service`? Only services the dispatcher accepts reach `security`. */
export function defaultKeyLookup(service) {
  if (typeof service !== 'string' || !SERVICE_RE.test(service)) return false;
  const fake = process.env.CH_API_KEYS_FAKE;
  if (fake !== undefined) return fake.split(',').map(s => s.trim()).includes(service);
  try { execFileSync('/usr/bin/security', keyLookupArgv(service), { stdio: 'ignore', timeout: 2000 }); return true; } catch { return false; }
}

function lookupKeys(services, keyLookup, now) {
  const out = new Map();
  for (const service of services) {
    if (typeof service !== 'string' || !SERVICE_RE.test(service)) continue;
    const hit = keyCache.get(service);
    if (hit && now - hit.at < KEY_TTL_MS) { out.set(service, hit.found); continue; }
    let found = false;
    try { found = keyLookup(service) === true; } catch { found = false; }
    keyCache.set(service, { at: now, found });
    out.set(service, found);
  }
  return out;
}

export function readCredits({ dataRoot, stateDir = autorunStateDir(), projectsDir = defaultProjectsDir(), keyLookup = defaultKeyLookup, now = Date.now() }) {
  const autorunRaw = readJson(path.join(dataRoot, 'autorun.json'));
  const ledger = readJson(path.join(stateDir, 'api-mode.json')) || { runs: [] };
  const records = readJson(path.join(stateDir, 'epic-runs.json')) || {};
  const batches = readJson(path.join(stateDir, 'runs.json')) || {};
  const runs = Array.isArray(ledger.runs) ? ledger.runs : [];
  const ids = [...new Set(runs.map(e => e?.sessionId || records?.[e?.epic]?.sessionId).filter(x => typeof x === 'string' && x))];
  const unrecorded = runs.filter(e => !(records?.[e?.epic]?.id === e?.id)).map(e => e?.sessionId).filter(x => typeof x === 'string' && x);
  const keys = lookupKeys(creditsConfig(autorunRaw).accounts.map(a => a.keychainService), keyLookup, Date.now());
  return creditsModel({ autorunRaw, ledger, records, batches, costs: sessionCosts(dataRoot, ids), transcriptAt: transcriptTimes(projectsDir, unrecorded), keys, now });
}

const getRoute = {
  method: 'GET',
  path: '/api/home/api-credits',
  handle({ deps }) { return { body: readCredits({ dataRoot: deps.dataRoot, ...(deps.apiCredits || {}) }) }; },
};

const putRoute = {
  method: 'PUT',
  path: '/api/home/api-credits',
  async handle({ req, deps }) {
    if (!/^application\/json\b/i.test(req.headers?.['content-type'] || '')) throw fail(415, 'Send the change as application/json.');
    let body;
    try { body = JSON.parse(await deps.readBody(req, MAX_BODY)); } catch (e) {
      throw fail(e.status || 400, e.status ? e.message : 'The request is not valid JSON.');
    }
    const file = path.join(deps.dataRoot, 'autorun.json');
    const raw = readJson(file); // read right before writing: the Autorun card's /api/autorun writes the same file
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(409, 'autorun.json is missing or not valid JSON; fix it by hand first.');
    const checked = validateCreditsEdit(body, creditsConfig(raw));
    if (!checked.ok) throw fail(400, checked.error);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(applyCreditsEdit(raw, checked.patch), null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
    return { body: readCredits({ dataRoot: deps.dataRoot, ...(deps.apiCredits || {}) }) };
  },
};

export default [getRoute, putRoute];
