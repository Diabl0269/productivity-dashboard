/**
 * cli/lib/automation-status.js (PRO122, PRO123): read-only status readers for a project's automations and
 * services (home.config.json `status`). Each reader is small, has a timeout and never throws: when it cannot
 * tell, it answers { ok: null, detail: 'why unknown' }.
 *
 *   mtime        newest modification time of a file or folder, against maxAgeMin
 *   json-file    a timestamp field (default "at") and an optional ok field of a JSON file; an optional `reasonField`
 *                ({ label, until, waiting }) marks a job that runs on time but holds its work (AGE207: the autorun tick's gate)
 *   log-tail     the last non-empty line of a log, its leading timestamp (else the file's mtime), ok/fail patterns
 *   launchctl    `launchctl print gui/<uid>/<label>`: loaded, last exit code, run interval or calendar times.
 *                Note: on a sandboxed shell launchctl answers "Operation not permitted"; the server must run outside it.
 *   gh-workflow  `gh run list --repo <r> --workflow <w> -L 1` (cached 60 s per workflow, like running-inputs.js). A failed run
 *                (`event`: newest run of that event on any branch, a failure is not red, PRO203)
 *                whose branch head has moved on (PRO195: a later commit did not start the workflow) is `outdated`, not failed.
 *                One GitHub refused to start because the Actions budget is used up (AGE613) is `waiting`, not failed
 *   http         GET with a 4.5 s timeout: https, or http to this computer only; never a user, token or key
 *   statuspage   (PRO222) a provider's public status API (<url>/api/v2/status.json); http and statuspage: status-web-readers.js
 *   hook-installed (AGE196) a Claude Code hook: its script exists (`path`) and some entry of the `hooks` of the settings file
 *                (default ~/.claude/settings.json) runs it; `last fired` from `logPath` (last line, or the last line matching
 *                `logMatch`) when the hook keeps a log
 *   file-exists  (AGE196) a skill or file: `path` exists
 *   none         nothing to read. With `monitored: false` and a `reason` it is a stated choice and shows "link only"
 *
 * Result: { lastRun: ISO|null, ok: true|false|null, late: bool, nextRun?: ISO, detail: string, off?: true,
 *   outdated?: true, neverRun?: true (nothing has run it yet), sinceLogin?: true (launchd only counts since login),
 *   waiting?: { label, until: ISO|null, text } }.
 * A source may carry a `name` (PRO186, display text): one row can group several sources, each listed by name in its fold.
 * readEntryStatus(entry) reads every source of one automation or service and joins them.
 * PRO222: when gh or a status page cannot be read, readStatus answers with the last good reading and says how old it is
 * (kept in memory, so it helps a running server; a one-shot command has none).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { readHttp, readStatuspage, clearStatuspageCache } from './status-web-readers.js';

export const READER_TIMEOUT_MS = 5000;
// gh answers in seconds, more with a dozen calls at once on a busy machine; the page shows "checking" meanwhile.
export const GH_TIMEOUT_MS = 20000;
const TAIL_BYTES = 64 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_DIR_ENTRIES = 5000;

const unknown = detail => ({ lastRun: null, ok: null, late: false, detail });
const iso = ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const clip = (s, n = 200) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/** "~/x" -> home dir; a relative path -> against baseDir (the config file's folder). */
export function expandPath(p, baseDir = process.cwd()) {
  if (typeof p !== 'string' || !p) return null;
  if (p === '~' || p.startsWith('~/')) return path.join(os.homedir(), p.slice(1));
  return path.resolve(baseDir || process.cwd(), p);
}

/** A time value from a file: ISO text, or epoch seconds / milliseconds. */
export function toMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v) { const n = Date.parse(v); return Number.isFinite(n) ? n : null; }
  return null;
}

function run(cmd, args, timeout) {
  return new Promise(resolve => {
    try {
      execFile(cmd, args, { timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        resolve({ err, stdout: stdout || '', stderr: stderr || '' });
      });
    } catch (err) { resolve({ err, stdout: '', stderr: '' }); }
  });
}

// ===== readers =====

export async function readMtime(src, { baseDir } = {}) {
  const file = expandPath(src.path, baseDir);
  let st;
  try { st = fs.statSync(file); } catch (e) { return unknown(e.code === 'ENOENT' ? `${src.path} does not exist` : `${src.path} could not be read (${e.code || e.message})`); }
  // `match` (folders only): count just the entries whose name matches, not the folder's own time, so a
  // job's own trace (say ".git" of a backup repo) is not hidden by other writers to the same folder.
  let re = null;
  if (src.match) { try { re = new RegExp(src.match); } catch { return unknown(`"match" ${JSON.stringify(src.match)} is not a valid pattern`); } }
  const dir = st.isDirectory();
  let newest = re && dir ? null : st.mtimeMs;
  if (dir) {
    let names = [];
    try { names = fs.readdirSync(file).filter(n => !re || re.test(n)).slice(0, MAX_DIR_ENTRIES); } catch { /* the folder's own time */ }
    for (const n of names) {
      try { newest = Math.max(newest ?? 0, fs.statSync(path.join(file, n)).mtimeMs); } catch { /* vanished */ }
    }
    if (newest === null) return unknown(`nothing in ${src.path} matches ${JSON.stringify(src.match)}`);
  }
  const detail = !dir ? `last change of ${src.path}` : re ? `newest entry of ${src.path} matching ${src.match}` : `newest file in ${src.path}`;
  return { lastRun: iso(newest), ok: null, late: false, detail };
}

function field(obj, dotted) {
  return String(dotted).split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

export async function readJsonFile(src, { baseDir, now = Date.now() } = {}) {
  const file = expandPath(src.path, baseDir);
  let data;
  try {
    if (fs.statSync(file).size > MAX_JSON_BYTES) return unknown(`${src.path} is larger than 1 MB`);
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return unknown(e.code === 'ENOENT' ? `${src.path} does not exist` : `${src.path} could not be read (${e.code || e.message.slice(0, 80)})`);
  }
  const key = src.field || 'at';
  const at = toMs(field(data, key));
  let ok = null;
  if (src.okField) {
    const v = field(data, src.okField);
    if (typeof v === 'number' && Number.isFinite(v) && /exit/i.test(src.okField)) ok = v === 0;
    else if (v === true || /^(ok|success|passed|true)$/i.test(String(v))) ok = true;
    else if (v === false || /^(fail|failed|failure|error|false)$/i.test(String(v))) ok = false;
  }
  if (at === null) return { ...unknown(`${src.path} has no time in "${key}"`), ok };
  const interval = Number(data?.intervalMin);
  const out = { lastRun: iso(at), ok, late: false, detail: `${path.basename(file)} "${key}"${src.okField ? `, "${src.okField}" = ${JSON.stringify(field(data, src.okField))}` : ''}` };
  if (Number.isFinite(interval) && interval > 0) out.intervalMin = interval;
  const waiting = src.reasonField ? waitingFrom(field(data, src.reasonField), now) : null;
  if (waiting) { out.waiting = waiting; out.detail += `; waiting: ${waiting.text}${waiting.detail ? ` (${clip(waiting.detail, 160)})` : ''}`; }
  return out;
}

const two = n => String(n).padStart(2, '0');
/** "14:00" today, else "Tue 11:00", in this computer's local time. */
export function untilWords(ms, now = Date.now()) {
  const d = new Date(ms);
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return new Date(now).toDateString() === d.toDateString() ? hm : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${hm}`;
}

/**
 * A reason object ({ name, label, detail, until, waiting: true }, the autorun tick's `gate`) as
 * { label, until, detail, text: "usage limit until 14:00" }, or null when it does not say the job is waiting.
 */
export function waitingFrom(g, now = Date.now()) {
  if (!g || typeof g !== 'object' || g.waiting !== true) return null;
  const label = String(g.label || g.name || 'waiting');
  const untilMs = toMs(g.until);
  if (untilMs !== null && untilMs <= now) return null; // the hold has lifted; the next tick will say what it does now
  return { label, until: iso(untilMs), detail: g.detail ? String(g.detail) : '', text: untilMs !== null ? `${label} until ${untilWords(untilMs, now)}` : label };
}

const TS_RE = /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/;

/** The last non-empty line of a text, and the time it starts with (or null). */
export function lastLine(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const line = lines[lines.length - 1] || '';
  const m = TS_RE.exec(line);
  return { line, at: m ? toMs(m[1].replace(' ', 'T')) : null };
}

export async function readLogTail(src, { baseDir } = {}) {
  const file = expandPath(src.path, baseDir);
  let text;
  let st;
  try {
    st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    try {
      const len = Math.min(st.size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) {
    return unknown(e.code === 'ENOENT' ? `${src.path} does not exist` : `${src.path} could not be read (${e.code || e.message})`);
  }
  const { line, at } = lastLine(text);
  if (!line) return { lastRun: iso(st.mtimeMs), ok: null, late: false, detail: `${src.path} is empty` };
  let ok = null;
  if (src.failPattern && new RegExp(src.failPattern, 'i').test(line)) ok = false;
  else if (src.okPattern && new RegExp(src.okPattern, 'i').test(line)) ok = true;
  return { lastRun: iso(at ?? st.mtimeMs), ok, late: false, detail: `last line: ${clip(line)}` };
}

/** Calendar times ({ Minute, Hour }) from `launchctl print`'s descriptors. */
export function calendarTimes(text) {
  const out = [];
  const re = /descriptor = \{([^}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const d = {};
    for (const [, k, v] of m[1].matchAll(/"(\w+)" => (\d+)/g)) d[k] = Number(v);
    if (Number.isFinite(d.Minute) || Number.isFinite(d.Hour)) out.push(d);
  }
  return out;
}

/** The next local time matching any { Minute?, Hour? } after `now` (Weekday / Day are not read). */
export function nextCalendarRun(times, now = Date.now()) {
  let best = null;
  for (const t of times) {
    for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
      const hours = Number.isFinite(t.Hour) ? [t.Hour] : [...Array(24).keys()];
      for (const h of hours) {
        const d = new Date(now);
        d.setDate(d.getDate() + dayOffset);
        d.setHours(h, Number.isFinite(t.Minute) ? t.Minute : 0, 0, 0);
        const ms = d.getTime();
        if (ms > now && (best === null || ms < best)) best = ms;
      }
    }
  }
  return best;
}

export async function readLaunchctl(src, { launchctl = 'launchctl', uid = process.getuid?.() ?? 501, now = Date.now(), timeout = READER_TIMEOUT_MS } = {}) {
  const target = `gui/${uid}/${src.label}`;
  const { err, stdout, stderr } = await run(launchctl, ['print', target], timeout);
  const text = `${stdout}\n${stderr}`;
  if (/Could not find service/i.test(text)) return { ...unknown(`not loaded: launchd has no job ${src.label}`), off: true };
  if (err || !/^\tstate = /m.test(stdout)) {
    const why = /not permitted/i.test(text) ? 'launchctl is not allowed here (run the server outside the sandbox)'
      : err?.code === 'ENOENT' ? 'launchctl is not on this computer' : `launchctl did not answer (${clip(stderr.trim() || err?.message || 'no output', 80)})`;
    return unknown(why);
  }
  const state = /^\tstate = (.+)$/m.exec(stdout)?.[1]?.trim() || 'unknown';
  const exit = /^\tlast exit code = (.+)$/m.exec(stdout)?.[1]?.trim() ?? null;
  const runs = /^\truns = (\d+)$/m.exec(stdout)?.[1] ?? null;
  const interval = Number(/^\trun interval = (\d+) seconds$/m.exec(stdout)?.[1]);
  // PRO179: launchd keeps the exit code of the run BEFORE the current one, so a job that is running now after an old
  // crash or deliberate restart (the tracker server's 75) is working, not failed.
  // PRO222: "never exited" is a first run in progress (ok) or a job launchd has not run since login (never run).
  const neverExited = exit !== null && /never exited/i.test(exit);
  const ok = state === 'running' && exit !== null ? true : exit === null || neverExited ? null : exit === '0';
  const out = { lastRun: null, ok, late: false, detail: `${neverExited && state !== 'running' ? 'not run since login; ' : ''}${state === 'running' ? 'running now' : 'loaded, not running'}; last exit code ${exit ?? 'unknown'}${state === 'running' && exit !== '0' && ok && !neverExited ? ' (it was restarted since)' : ''}${runs ? `; ${runs} runs since login` : ''}` };
  if (state === 'running') out.running = true;
  else if (neverExited) Object.assign(out, { neverRun: true, sinceLogin: true });
  if (Number.isFinite(interval) && interval > 0) out.intervalMin = interval / 60;
  const next = nextCalendarRun(calendarTimes(stdout), now);
  if (next !== null) out.nextRun = iso(next);
  return out;
}

const ghCache = new Map();
// PRO222: the last good reading of a source that reads the network. Apart from ghCache, which drops an entry on an error.
const lastGood = new Map();
export function clearGhCache() { ghCache.clear(); lastGood.clear(); clearStatuspageCache(); }
// A kept reading older than this says nothing about now (a broken `gh` sign-in would else stay green for ever).
export const KEPT_MAX_MS = 60 * 60e3;
const LAST_GOOD_KEYS = {
  'gh-workflow': src => [src.repo, src.workflow, src.branch || '', src.event || ''],
  statuspage: src => [src.url],
};

function agoWords(ms, now = Date.now()) {
  const min = Math.max(0, Math.round((now - ms) / 60e3));
  return min < 60 ? `${min} min ago` : min < 2880 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
}

// One cached gh call (same minute-long cache for the run list and the failed run's jobs).
function ghCached(key, gh, args, ttlMs, timeout) {
  const hit = ghCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = run(gh, args, timeout);
  ghCache.set(key, { at: Date.now(), promise });
  return promise;
}

const BUDGET_RE = /actions budget is preventing further use/i;
export const BUDGET_TEXT = 'GitHub Actions budget used up';
const jobsIn = stdout => { try { return JSON.parse(stdout).jobs || []; } catch { return []; } };
const concluded = (job, ...names) => names.includes(String(job.conclusion).toLowerCase());

// AGE613: a job GitHub refused to start has no steps, and only its check-run annotation says why. True only when every
// failed job says it is the budget; one real failure, or any gh failure here, keeps the run red.
async function budgetBlocked(jobs, { src, key, gh, ttlMs, left }) {
  const bad = jobs.filter(j => !concluded(j, 'success', 'skipped', 'neutral', 'cancelled'));
  if (!bad.length || bad.some(j => j.databaseId == null || !Array.isArray(j.steps) || j.steps.length)) return false;
  const said = await Promise.all(bad.map(async j => {
    const noteKey = `${key}\0annotations\0${j.databaseId}`;
    const a = await ghCached(noteKey, gh, ['api', `repos/${src.repo}/check-runs/${j.databaseId}/annotations`, '-q', '.[].message'], ttlMs, left());
    if (a.err) ghCache.delete(noteKey);
    return !a.err && BUDGET_RE.test(a.stdout);
  }));
  return said.every(Boolean);
}

// PRO191: asks the default branch (`src.branch`, else main) so a PR branch or a re-run does not decide the row, and
// names the failing job of a failed run. A later green run of the workflow is the newest run, so it clears an old failure.
// PRO195: when the branch head is no longer the failed run's commit, the row is `outdated` (ok null), not red.
// PRO203: `src.event` (e.g. pull_request) is for workflows that never run on the default branch: any branch, and a failed
// run is one PR's verdict, not a broken workflow, so it reads `ok: null` with the failure in the detail.
export async function readGhWorkflow(src, { gh = 'gh', ttlMs = 60e3, timeout = READER_TIMEOUT_MS } = {}) {
  const branch = typeof src.branch === 'string' && src.branch ? src.branch : 'main';
  const event = typeof src.event === 'string' && src.event ? src.event : null;
  const key = `${gh}\0${src.repo}\0${src.workflow}\0${event ? `event:${event}` : branch}`;
  // PRO222: one deadline for the whole reader, just inside readStatus's, so a slow detail call cannot discard the run list.
  const end = Date.now() + Math.floor(timeout * 0.9);
  const left = () => Math.max(1, end - Date.now());
  const { err, stdout, stderr } = await ghCached(key, gh, ['run', 'list', '--repo', src.repo, '--workflow', src.workflow, ...(event ? ['--event', event] : ['--branch', branch]), '-L', '1', '--json', 'status,conclusion,createdAt,url,displayTitle,headBranch,headSha,event,databaseId'], ttlMs, left());
  if (err) {
    ghCache.delete(key);
    const why = err.killed ? 'no answer in time' : clip((stderr || err.message).trim().split('\n')[0], 100);
    return { ...unknown(err.code === 'ENOENT' ? 'gh (GitHub CLI) is not installed' : `gh did not answer (${why})`), unread: true };
  }
  let r;
  try { r = JSON.parse(stdout)[0]; } catch { return { ...unknown('gh gave an answer that is not JSON'), unread: true }; }
  if (!r) return { ...unknown(`no runs of "${src.workflow}" on ${event || branch} yet`), neverRun: true };
  const done = String(r.status).toLowerCase() === 'completed';
  const concl = String(r.conclusion || '').toLowerCase();
  const ok = !done ? null : concl === 'success' ? true : ['skipped', 'neutral'].includes(concl) ? null : false;
  const title = clip(r.displayTitle || src.workflow, 120);
  let detail = `${done ? concl || 'finished' : 'running now'}: ${title}`;
  if (ok === false) {
    const jobsKey = `${key}\0jobs\0${r.databaseId}`;
    const headKey = `${key}\0head`;
    const readJobs = async () => {
      if (r.databaseId == null) return { jobs: [], blocked: false };
      const j = await ghCached(jobsKey, gh, ['run', 'view', String(r.databaseId), '--repo', src.repo, '--json', 'jobs'], ttlMs, left());
      if (j.err) { ghCache.delete(jobsKey); return { jobs: [], blocked: false }; }
      const jobs = jobsIn(j.stdout);
      return { jobs, blocked: await budgetBlocked(jobs, { src, key, gh, ttlMs, left }) };
    };
    // Together: the whole reader races one timeout. A PR row never asks for the branch head.
    const [{ jobs, blocked }, h] = await Promise.all([
      readJobs(),
      !event && r.headSha ? ghCached(headKey, gh, ['api', `repos/${src.repo}/commits/${branch}`, '--jq', '.sha'], ttlMs, left()) : null,
    ]);
    const job = (jobs.find(x => concluded(x, 'failure')) || jobs.find(x => concluded(x, 'cancelled', 'timed_out')) || {}).name || '';
    const when = toMs(r.createdAt);
    const tail = `${title}${job ? `, job "${clip(job, 60)}"` : ''}${when ? `, ${agoWords(when)}` : ''}`;
    if (h?.err) ghCache.delete(headKey);
    // AGE613: nothing ran, so this is not a broken build (ok null starts no failure triage).
    if (blocked) return { lastRun: r.createdAt || null, ok: null, late: false, url: r.url || null, waiting: { label: BUDGET_TEXT, until: null, detail: '', text: BUDGET_TEXT }, detail: `not started, ${BUDGET_TEXT}, on ${r.headBranch || branch}: ${tail}` };
    if (event) return { lastRun: r.createdAt || null, ok: null, late: false, url: r.url || null, detail: `${concl} on ${r.headBranch}: ${title}` };
    const head = h && !h.err ? h.stdout.trim() : '';
    if (head && head !== r.headSha) {
      detail = `a later commit to ${branch} did not rebuild this (it failed on ${String(r.headSha).slice(0, 7)}: ${tail})`;
      return { lastRun: r.createdAt || null, ok: null, outdated: true, late: false, url: r.url || null, detail };
    }
    detail = `${concl || 'failed'} on ${r.headBranch || branch}: ${tail}`;
  }
  return { lastRun: r.createdAt || null, ok, late: false, url: r.url || null, detail };
}

// ===== AGE196: hooks and files =====

/** [{ event, command }] of every hook in a Claude Code settings object. */
export function settingsHookCommands(settings) {
  const out = [];
  const hooks = settings && typeof settings === 'object' ? settings.hooks : null;
  for (const [event, groups] of Object.entries(hooks && typeof hooks === 'object' ? hooks : {})) {
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const h of Array.isArray(g?.hooks) ? g.hooks : []) if (typeof h?.command === 'string') out.push({ event, command: h.command });
    }
  }
  return out;
}

export async function readHookInstalled(src, { baseDir } = {}) {
  const script = expandPath(src.path, baseDir);
  const name = path.basename(script);
  if (!fs.existsSync(script)) return { lastRun: null, ok: false, late: false, detail: `the hook script ${src.path} is missing` };
  const settingsPath = expandPath(src.settings || '~/.claude/settings.json', baseDir);
  let settings;
  try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch (e) {
    return { ...unknown(e.code === 'ENOENT' ? `${src.settings || '~/.claude/settings.json'} does not exist, so it cannot say whether ${name} is registered` : `${src.settings || '~/.claude/settings.json'} could not be read (${e.code || 'not valid JSON'})`), note: 'script found, registration not readable' };
  }
  const hit = settingsHookCommands(settings).find(h => h.command.split(/\s+/).some(t => path.basename(t) === name));
  if (!hit) return { lastRun: null, ok: false, late: false, detail: `${name} exists but no hook in ${src.settings || '~/.claude/settings.json'} runs it` };
  // The registered copy (the installer copies the script into ~/.claude/hooks) must exist too.
  const token = hit.command.split(/\s+/).find(t => path.basename(t) === name);
  const copy = expandPath(token.replace(/^\$HOME/, '~'), baseDir);
  if (copy && !fs.existsSync(copy)) return { lastRun: null, ok: false, late: false, detail: `${hit.event} hook is registered, but its file ${token} is missing` };
  let lastRun = null;
  let fired = 'last fired: not recorded (this hook keeps no log)';
  if (src.logPath) {
    let text = '';
    let mtime = null;
    try { const f = expandPath(src.logPath, baseDir); text = fs.readFileSync(f, 'utf8').slice(-TAIL_BYTES); mtime = fs.statSync(f).mtimeMs; } catch { /* no log yet */ }
    let re = null;
    try { re = src.logMatch ? new RegExp(src.logMatch) : null; } catch { /* the whole log */ }
    const lines = text.split(/\r?\n/).filter(l => l.trim() && (!re || re.test(l)));
    const last = lines.length ? lines[lines.length - 1] : null;
    const at = last ? (lastLine(last).at ?? mtime) : null;
    if (at !== null) { lastRun = iso(at); fired = `last logged ${iso(at)}`; } else fired = `last fired: nothing in ${src.logPath} yet`;
  }
  return { lastRun, ok: true, late: false, note: lastRun ? undefined : 'installed, last fired not recorded', detail: `installed: script found, registered under ${hit.event}; ${fired}` };
}

export async function readFileExists(src, { baseDir } = {}) {
  const file = expandPath(src.path, baseDir);
  try {
    const st = fs.statSync(file);
    return { lastRun: null, ok: true, late: false, note: 'file present', detail: `${src.path} exists (changed ${iso(st.mtimeMs)})` };
  } catch (e) {
    return { lastRun: null, ok: false, late: false, detail: e.code === 'ENOENT' ? `${src.path} does not exist` : `${src.path} could not be read (${e.code || e.message})` };
  }
}

/** A "none" source: a stated choice ("link only" with its reason), never "unknown". */
export function readNone(src) {
  const why = typeof src.reason === 'string' && src.reason.trim() ? src.reason.trim() : null;
  return {
    lastRun: null, ok: null, late: false, notMonitored: true,
    detail: `no live status (link only): ${why || 'the config does not say why; add "monitored": false and a "reason"'}`,
    reason: why,
  };
}

const READERS = {
  'hook-installed': readHookInstalled,
  'file-exists': readFileExists,
  mtime: readMtime,
  'json-file': readJsonFile,
  'log-tail': readLogTail,
  launchctl: readLaunchctl,
  'gh-workflow': readGhWorkflow,
  http: readHttp,
  statuspage: readStatuspage,
  none: async src => readNone(src),
};

/**
 * Remember a good reading; answer a failed read (`unread`) with it and its age. maxAgeMin then applies to its lastRun; a
 * reading with no run time (a status page) is dropped once it is older than that.
 */
function withLastGood(src, result, now) {
  const { unread, ...r } = result;
  const parts = LAST_GOOD_KEYS[src.type]?.(src);
  if (!parts) return r;
  const key = [src.type, ...parts].join('\0');
  if (!unread) { lastGood.set(key, { at: toMs(r.checkedAt) ?? now, value: { ...r } }); return r; }
  const kept = lastGood.get(key);
  const stale = kept && (now - kept.at > KEPT_MAX_MS || (!kept.value.lastRun && src.maxAgeMin && now - kept.at > src.maxAgeMin * 60e3));
  if (!kept || stale) return r;
  const age = agoWords(kept.at, now);
  return { ...kept.value, kept: age, detail: `${r.detail}; reading from ${age}: ${kept.value.detail}` };
}

/** One source with its own timeout; never throws. maxAgeMin decides `late`. */
export async function readStatus(src, opts = {}) {
  const now = opts.now ?? Date.now();
  const reader = READERS[src?.type];
  if (!reader) return unknown(`unknown status type ${JSON.stringify(src?.type)}`);
  const timeout = opts.timeout ?? (src.type === 'gh-workflow' ? GH_TIMEOUT_MS : READER_TIMEOUT_MS);
  let timer;
  const silent = `no answer within ${Math.round(timeout / 1000)} s`;
  const why = src.type === 'gh-workflow' ? `gh did not answer (${silent})` : silent; // a busy machine can beat gh's own deadline
  const late = new Promise(resolve => { timer = setTimeout(() => resolve({ ...unknown(why), unread: true }), timeout); });
  let r;
  try { r = await Promise.race([Promise.resolve().then(() => reader(src, { ...opts, now, timeout })), late]); } catch (e) { r = { ...unknown(`could not be read (${clip(e.message, 80)})`), unread: true }; } finally { clearTimeout(timer); }
  r = withLastGood(src, r, now);
  const last = toMs(r.lastRun);
  if (src.maxAgeMin && last !== null) r.late = now - last > src.maxAgeMin * 60e3;
  if (src.maxAgeMin && last !== null && !r.nextRun && !r.intervalMin) r.dueBy = iso(last + src.maxAgeMin * 60e3);
  return { type: src.type, ...(src.name ? { name: src.name } : {}), ...r };
}

/**
 * Every source of an entry, joined: newest lastRun, ok false if any says false (else true if any says
 * true), late if any is late, off if launchd does not know the job, the first nextRun (or lastRun plus
 * the run interval), every detail. A source that ran with no failure counts as ok.
 * AGE207: a source that is on time (not late) and says the job is waiting (json-file `reasonField`) makes the entry
 * `waiting` with its reason; the other sources' lateness is then not a problem (the log only repeats an unchanged hold
 * once an hour), so `late` is false. A failure or a late heartbeat still wins.
 * PRO195: an `outdated` source with no failing one makes the entry `outdated` with ok null, whatever the others say.
 */
export function joinStatus(parts, now = Date.now()) {
  if (!parts.length) return { lastRun: null, ok: null, late: false, detail: 'no status in the config', sources: [] };
  // AGE196: "link only" sources are a stated choice; they only decide the state when nothing else is read.
  const real = parts.filter(p => !p.notMonitored);
  if (!real.length) return { lastRun: null, ok: null, late: false, notMonitored: true, reason: parts.find(p => p.reason)?.reason || null, detail: parts.map(p => p.detail).filter(Boolean).join(' · '), sources: parts };
  const lastMs = parts.map(p => toMs(p.lastRun)).filter(n => n !== null);
  const lastRun = lastMs.length ? iso(Math.max(...lastMs)) : null;
  let ok = parts.some(p => p.ok === false) ? false : parts.some(p => p.ok === true) ? true : null;
  const wait = parts.find(p => p.waiting && !p.late);
  const late = wait ? false : parts.some(p => p.late);
  const outdated = ok !== false && parts.some(p => p.outdated);
  if (outdated) ok = null; // neither red nor green: another source being ok does not rebuild it
  else if (ok === null && lastRun && !late) ok = true;
  const out = { lastRun, ok, late, detail: parts.map(p => p.detail).filter(Boolean).join(' · '), sources: parts };
  if (outdated) out.outdated = true;
  const never = real.filter(p => p.neverRun);
  if (ok === null && !lastRun && never.length) {
    out.neverRun = true;
    if (never.every(p => p.sinceLogin)) out.sinceLogin = true;
  }
  if (wait) out.waiting = wait.waiting;
  const kept = parts.find(p => p.kept)?.kept;
  if (kept) out.kept = kept;
  const note = parts.find(p => p.note)?.note;
  if (note) out.note = note;
  if (parts.some(p => p.running)) out.running = true;
  if (parts.some(p => p.off)) out.off = true;
  const interval = parts.find(p => p.intervalMin)?.intervalMin;
  const next = parts.find(p => p.nextRun)?.nextRun || (interval && lastRun ? iso(Math.max(toMs(lastRun) + interval * 60e3, now)) : null);
  if (next) out.nextRun = next;
  const url = parts.find(p => p.url)?.url;
  if (url) out.url = url;
  return out;
}

/** Read all of an automation's or service's `status` sources in parallel and join them. */
export async function readEntryStatus(entry, opts = {}) {
  const list = Array.isArray(entry?.status) ? entry.status : entry?.status ? [entry.status] : [];
  const parts = await Promise.all(list.map(src => readStatus(src, opts)));
  return joinStatus(parts, opts.now ?? Date.now());
}
