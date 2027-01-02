/**
 * home.config.json: the "How it runs" keys (pure, no fs, no DOM): `automations[]`, `services[]` and
 * `lifecycle`. shared/home-config.js calls these while it normalises the file; every problem is a
 * plain-words line in `errors` and the entry is kept or skipped, never thrown. Meaning of each key:
 * docs/home-page.md ("How it runs").
 */

import { isPlainObject, shown, str, strOrNull, strList, regex, id as checkId, unknownKeys, objList } from './home-config-check.js';
import { LIFECYCLE_STAGE_IDS, STAGE_LINK_KEYS } from './lifecycle.js';
import { normRun } from './automation-run.js';

export const AUTOMATION_KINDS = ['launchd', 'cron', 'hook', 'ci', 'skill', 'file', 'inside'];
export const AUTOMATION_STATUS_TYPES = ['json-file', 'log-tail', 'launchctl', 'gh-workflow', 'mtime', 'hook-installed', 'file-exists', 'none'];
export const SERVICE_STATUS_TYPES = ['gh-workflow', 'http', 'statuspage', 'json-file', 'none'];

/** The group a row lands in when the config names none. */
export const KIND_GROUPS = {
  launchd: 'Scheduled jobs',
  cron: 'Scheduled jobs',
  inside: 'Inside another job',
  hook: 'Hooks',
  ci: 'CI',
  skill: 'By hand',
  file: 'By hand',
};
export const GROUP_ORDER = ['Scheduled jobs', 'Inside another job', 'Hooks', 'CI', 'By hand'];

/** Chip states of a status result, in plain words; `problem` ones show under "Only problems". */
export const HEALTH_STATES = {
  ok: { label: 'ok', problem: false },
  late: { label: 'late', problem: true },
  waiting: { label: 'waiting', problem: false },
  outdated: { label: 'not rebuilt', problem: false },
  failed: { label: 'failed', problem: true },
  off: { label: 'off', problem: true },
  neverRun: { label: 'never run', problem: false },
  unmonitored: { label: 'link only', problem: false },
  unknown: { label: 'unknown', problem: false },
  checking: { label: 'checking', problem: false },
};

/** 'ok' | 'waiting' | 'outdated' | 'late' | 'failed' | 'off' | 'neverRun' | 'unmonitored' | 'unknown' | 'checking' for one result (cli/lib/automation-status.js).
 * 'waiting' (AGE207, AGE613): its work is held for a stated reason (a usage limit, the Actions budget), so it is not a problem.
 * 'outdated' (PRO195): its last run failed, but the branch has moved on without rebuilding it; not a problem either.
 * 'neverRun' (PRO222): nothing has run it yet (a workflow with no runs, a LaunchAgent not run since login); not a problem. */
export function healthState(result) {
  if (!result || result.checking) return 'checking';
  if (result.notMonitored) return 'unmonitored'; // AGE196: a deliberate state with a reason, not "unknown"
  if (result.off) return 'off';
  if (result.ok === false) return 'failed';
  if (result.waiting) return 'waiting';
  if (result.late) return 'late';
  if (result.outdated) return 'outdated';
  if (result.ok === true) return 'ok';
  if (result.neverRun) return 'neverRun';
  return 'unknown';
}

/** Counts by state and the rows with a problem: { counts: { ok, late, ... }, problems: [{ id, name, state }] }. */
export function summarizeHealth(rows = []) {
  const counts = Object.fromEntries(Object.keys(HEALTH_STATES).map(k => [k, 0]));
  const problems = [];
  for (const r of rows) {
    const s = healthState(r.result);
    counts[s] += 1;
    if (HEALTH_STATES[s].problem) problems.push({ id: r.id, name: r.name, state: s });
  }
  return { counts, problems };
}

/** "just now", "4 min ago", "3 h ago", "2 days ago" (or "in 6 min" for a future time); '' when unknown. */
export function relTime(isoText, now = Date.now()) {
  const ms = Date.parse(isoText);
  if (!Number.isFinite(ms)) return '';
  const diff = ms - now;
  const min = Math.round(Math.abs(diff) / 60e3);
  let span;
  if (min < 1) return diff > 0 ? 'in under a minute' : 'just now';
  if (min < 60) span = `${min} min`;
  else if (min < 48 * 60) span = `${Math.round(min / 60)} h`;
  else span = `${Math.round(min / 1440)} days`;
  return diff > 0 ? `in ${span}` : `${span} ago`;
}

export const STATUS_KEYS = ['type', 'name', 'path', 'field', 'okField', 'reasonField', 'label', 'repo', 'workflow', 'branch', 'event', 'url', 'okPattern', 'failPattern', 'match', 'maxAgeMin', 'settings', 'logPath', 'logMatch', 'writes', 'monitored', 'reason'];
/** What each status type needs, beyond `type`. */
const NEEDS = {
  'json-file': ['path'],
  'log-tail': ['path'],
  launchctl: ['label'],
  'gh-workflow': ['repo', 'workflow'],
  mtime: ['path'],
  'hook-installed': ['path'],
  'file-exists': ['path'],
  http: ['url'],
  statuspage: ['url'],
  none: [],
};
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * Why a status URL may not be fetched, or null when it may. Only https, or plain http to this
 * computer (localhost, 127.0.0.1, [::1]); never a user name or password, and never anything that
 * looks like a secret in the address (an "@", "token", "key=").
 */
export function httpUrlProblem(url) {
  if (typeof url !== 'string' || !url) return 'should be a web address';
  if (/@|token|key=|secret|password/i.test(url)) return 'must not hold a user, token, key or password (the tracker never sends secrets)';
  let u;
  try { u = new URL(url); } catch { return 'is not a valid web address'; }
  if (u.username || u.password) return 'must not hold a user name or password';
  const loop = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && loop) return null;
  return 'should start with https:// (plain http only for localhost)';
}

/** A link a person opens (console, docs): http(s) only. */
function linkOrNull(obj, key, where, errors) {
  const v = strOrNull(obj, key, where, errors);
  if (v === null) return null;
  if (!/^https?:\/\//i.test(v) && !v.startsWith('/') && !v.startsWith('~') && !/^[\w.-]+\//.test(v)) {
    errors.push(`${where}: "${key}" should be a web address (https://...) or a file path, got ${shown(v)}; ignored.`);
    return null;
  }
  return v;
}

/** One status source: { type, ...its keys }, or null (with a problem) when unusable. */
function normStatus(raw, where, errors, types) {
  if (!isPlainObject(raw)) {
    errors.push(`${where}: should be an object like { "type": "${types[0]}", ... }, got ${shown(raw)}; no status is read.`);
    return null;
  }
  if (!types.includes(raw.type)) {
    errors.push(`${where}: "type" should be one of ${types.join(', ')}, got ${shown(raw.type)}; no status is read.`);
    return null;
  }
  unknownKeys(raw, STATUS_KEYS, where, errors);
  const out = { type: raw.type };
  for (const key of ['name', 'path', 'field', 'okField', 'reasonField', 'label', 'repo', 'workflow', 'branch', 'event', 'url', 'settings', 'logPath', 'writes', 'reason']) {
    const v = strOrNull(raw, key, where, errors);
    if (v !== null) out[key] = key === 'name' ? v.trim() : v;
  }
  for (const key of ['okPattern', 'failPattern', 'match', 'logMatch']) {
    const v = regex(raw, key, where, errors);
    if (v !== null) out[key] = v;
  }
  if (raw.monitored !== undefined && raw.monitored !== null) {
    if (typeof raw.monitored === 'boolean') out.monitored = raw.monitored;
    else errors.push(`${where}: "monitored" should be true or false, got ${shown(raw.monitored)}; ignored.`);
  }
  if (raw.maxAgeMin !== undefined && raw.maxAgeMin !== null) {
    if (typeof raw.maxAgeMin === 'number' && Number.isFinite(raw.maxAgeMin) && raw.maxAgeMin > 0) out.maxAgeMin = raw.maxAgeMin;
    else errors.push(`${where}: "maxAgeMin" should be a number of minutes above 0, got ${shown(raw.maxAgeMin)}; ignored.`);
  }
  const missing = NEEDS[out.type].filter(k => out[k] === undefined);
  if (missing.length) {
    errors.push(`${where}: a "${out.type}" status needs ${missing.map(k => `"${k}"`).join(' and ')}; no status is read.`);
    return null;
  }
  if (out.label && !LABEL_RE.test(out.label)) {
    errors.push(`${where}: "label" should be a launchd label like "com.example.job", got ${shown(out.label)}; no status is read.`);
    return null;
  }
  if (out.repo && !REPO_RE.test(out.repo)) {
    errors.push(`${where}: "repo" should be "owner/name", got ${shown(out.repo)}; no status is read.`);
    return null;
  }
  if (out.url) {
    const bad = httpUrlProblem(out.url);
    if (bad) {
      errors.push(`${where}: "url" ${bad}; no status is read.`);
      return null;
    }
  }
  return out;
}

/** `status` as a list of sources (one object or a list; missing = []). */
function normStatusList(raw, here, errors, types) {
  if (raw === undefined || raw === null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((s, i) => normStatus(s, `${here} > status${Array.isArray(raw) ? `[${i}]` : ''}`, errors, types)).filter(Boolean);
}

/** Shared id / name / what checks of an automation or a service; null when skipped. */
function base(e, i, key, seen, errors) {
  const where = `${key}[${i}]`;
  if (!isPlainObject(e)) {
    errors.push(`${where}: should be an object with "id", "name" and "what", got ${shown(e)}; skipped.`);
    return null;
  }
  const eid = checkId(e, where, errors);
  if (eid === null) return null;
  const here = `${key.replace(/s$/, '')} "${eid}"`;
  if (seen.has(eid)) {
    errors.push(`${here}: the id "${eid}" is used twice in "${key}"; the second is skipped.`);
    return null;
  }
  seen.add(eid);
  const name = typeof e.name === 'string' && e.name ? e.name : eid;
  if (name === eid && e.name !== eid) errors.push(`${here}: "name" is missing; the id is shown instead.`);
  // Keys this file does not know are kept as they are (later features add their own, e.g. a map box).
  return { here, out: { ...e, id: eid, name, what: str(e, 'what', here, errors) } };
}

/** automations[]: { id, name, what, trigger, kind, group, status: [sources], docs }. */
export function normAutomations(raw, errors, boxIds = null) {
  const seen = new Set();
  return objList(raw, 'automations', '', errors).map((e, i) => {
    const b = base(e, i, 'automations', seen, errors);
    if (!b) return null;
    const { here, out } = b;
    let kind = null;
    if (e.kind !== undefined && e.kind !== null) {
      if (AUTOMATION_KINDS.includes(e.kind)) kind = e.kind;
      else errors.push(`${here}: "kind" should be one of ${AUTOMATION_KINDS.join(', ')}, got ${shown(e.kind)}; ignored.`);
    }
    const group = strOrNull(e, 'group', here, errors);
    const run = normRun(e.run, here, errors);
    let usedBy = strList(e, 'usedBy', here, errors);
    if (boxIds) {
      const unknown = usedBy.filter(u => !boxIds.has(u));
      if (unknown.length) errors.push(`${here}: "usedBy" names ${unknown.map(u => `"${u}"`).join(', ')}, which ${unknown.length === 1 ? 'is' : 'are'} not a group, area or part id; ignored.`);
      usedBy = usedBy.filter(u => boxIds.has(u));
    }
    return {
      ...out,
      usedBy,
      ...(run ? { run } : {}),
      trigger: str(e, 'trigger', here, errors),
      kind,
      group: group || (kind ? KIND_GROUPS[kind] : 'Other'),
      status: normStatusList(e.status, here, errors, AUTOMATION_STATUS_TYPES),
      docs: linkOrNull(e, 'docs', here, errors),
    };
  }).filter(Boolean);
}

/** services[]: { id, name, what, usedBy[], console, status: [sources], cost, account, plan }. */
export function normServices(raw, errors, boxIds = null) {
  const seen = new Set();
  return objList(raw, 'services', '', errors).map((e, i) => {
    const b = base(e, i, 'services', seen, errors);
    if (!b) return null;
    const { here, out } = b;
    let usedBy = strList(e, 'usedBy', here, errors);
    if (boxIds) {
      const unknown = usedBy.filter(u => !boxIds.has(u));
      if (unknown.length) errors.push(`${here}: "usedBy" names ${unknown.map(u => `"${u}"`).join(', ')}, which ${unknown.length === 1 ? 'is' : 'are'} not a group, area or part id; ignored.`);
      usedBy = usedBy.filter(u => boxIds.has(u));
    }
    let link = linkOrNull(e, 'console', here, errors);
    if (link && !/^https?:\/\//i.test(link)) {
      errors.push(`${here}: "console" should be a web address (https://...), got ${shown(link)}; ignored.`);
      link = null;
    }
    let cost = null;
    if (typeof e.cost === 'string') cost = e.cost;
    else if (isPlainObject(e.cost) && typeof e.cost.note === 'string') cost = e.cost.note;
    else if (e.cost !== undefined && e.cost !== null) errors.push(`${here}: "cost" should be text or { "note": "..." }, got ${shown(e.cost)}; ignored.`);
    const account = strOrNull(e, 'account', here, errors);
    const plan = strOrNull(e, 'plan', here, errors);
    return { ...out, usedBy, console: link, status: normStatusList(e.status, here, errors, SERVICE_STATUS_TYPES), cost, account, plan };
  }).filter(Boolean);
}

/** One "where the AI runs" chain: { nodes: [{ id, name, what, box? }], edges: [{ from, to, label? }] }; null when absent. */
function normAiPath(v, errors, boxIds) {
  if (v === undefined || v === null) return null;
  const where = 'lifecycle > ai';
  if (!isPlainObject(v)) {
    errors.push(`${where}: should be an object like { "nodes": [...], "edges": [...] }, got ${shown(v)}; ignored.`);
    return null;
  }
  unknownKeys(v, ['title', 'nodes', 'edges'], where, errors);
  const seen = new Set();
  const nodes = objList(v, 'nodes', where, errors).map((n, i) => {
    const here = `${where} > nodes[${i}]`;
    if (!isPlainObject(n) || typeof n.id !== 'string' || !n.id || seen.has(n.id)) {
      errors.push(`${here}: needs a unique "id" text, got ${shown(isPlainObject(n) ? n.id : n)}; skipped.`);
      return null;
    }
    seen.add(n.id);
    unknownKeys(n, ['id', 'name', 'what', 'box'], here, errors);
    let box = strOrNull(n, 'box', here, errors);
    if (box && boxIds && !boxIds.has(box)) {
      errors.push(`${here}: "box" should be a group, area or part id, got ${shown(box)}; ignored.`);
      box = null;
    }
    return { id: n.id, name: str(n, 'name', here, errors) || n.id, what: str(n, 'what', here, errors), box };
  }).filter(Boolean);
  const edges = objList(v, 'edges', where, errors).map((e, i) => {
    const here = `${where} > edges[${i}]`;
    if (!isPlainObject(e) || !seen.has(e.from) || !seen.has(e.to)) {
      errors.push(`${here}: "from" and "to" should be ids of the nodes, got ${shown(isPlainObject(e) ? `${e.from} > ${e.to}` : e)}; skipped.`);
      return null;
    }
    unknownKeys(e, ['from', 'to', 'label'], here, errors);
    return { from: e.from, to: e.to, label: strOrNull(e, 'label', here, errors) };
  }).filter(Boolean);
  return { title: strOrNull(v, 'title', where, errors), nodes, edges };
}

/**
 * lifecycle: { stages: [{ id, label?, hide?, job?, skill?, page? }], ai? } -> the same, with known ids only
 * (null when absent). `job` is an automation id (the row the stage links to), `skill` the skill file that
 * does the work, `page` a handbook page; `ai` is the small "where the AI runs" chain (app -> backend -> model).
 * @param {object} raw the file
 * @param {string[]} errors
 * @param {{ boxIds?: Set<string>|null, automationIds?: Set<string>|null }} [known] ids to check the links against
 */
export function normLifecycle(raw, errors, known = {}) {
  const v = raw.lifecycle;
  if (v === undefined || v === null) return null;
  if (!isPlainObject(v)) {
    errors.push(`the file: "lifecycle" should be an object like { "stages": [{ "id": "ready", "label": "..." }] }, got ${shown(v)}; ignored.`);
    return null;
  }
  unknownKeys(v, ['stages', 'ai'], 'lifecycle', errors);
  const stages = objList(v, 'stages', 'lifecycle', errors).map((s, i) => {
    const where = `lifecycle > stages[${i}]`;
    if (!isPlainObject(s) || !LIFECYCLE_STAGE_IDS.includes(s.id)) {
      errors.push(`${where}: "id" should be one of ${LIFECYCLE_STAGE_IDS.join(', ')}, got ${shown(isPlainObject(s) ? s.id : s)}; ignored.`);
      return null;
    }
    unknownKeys(s, ['id', 'label', 'hide', ...STAGE_LINK_KEYS], where, errors);
    const out = { id: s.id };
    const label = strOrNull(s, 'label', where, errors);
    if (label) out.label = label;
    for (const key of STAGE_LINK_KEYS) {
      const link = strOrNull(s, key, where, errors);
      if (!link) continue;
      if (key === 'job' && known.automationIds && !known.automationIds.has(link)) {
        errors.push(`${where}: "job" should be the id of an automation, got ${shown(link)}; ignored.`);
        continue;
      }
      out[key] = link;
    }
    if (s.hide !== undefined) {
      if (typeof s.hide === 'boolean') out.hide = s.hide;
      else errors.push(`${where}: "hide" should be true or false, got ${shown(s.hide)}; ignored.`);
    }
    return out;
  }).filter(Boolean);
  return { stages, ai: normAiPath(v.ai, errors, known.boxIds || null) };
}

/**
 * AGE196 guard (kind: silent-disabled, a state shown with no condition named): the entries (automations or services) with a
 * `status` source of type "none" that does not say `"monitored": false` and a `"reason"`. A config test fails on any.
 * @returns {string[]} one plain-words line per offending entry, [] when every "none" is a stated choice
 */
export function unexplainedNoStatus(entries = []) {
  const out = [];
  for (const e of entries) {
    const list = Array.isArray(e?.status) ? e.status : e?.status ? [e.status] : [];
    for (const s of list) {
      if (s?.type === 'none' && !(s.monitored === false && typeof s.reason === 'string' && s.reason.trim())) {
        out.push(`${e.id}: status "none" needs "monitored": false and a "reason" saying why it has no live status`);
      }
    }
  }
  return out;
}

/**
 * AGE196 `couldMerge`: [{ ids: [automation or service ids], why: "plain words" }], Claude's report of jobs that look redundant.
 * Report only: nothing is removed from this list. An id that is not an automation or service is dropped with a problem line.
 */
export function normCouldMerge(raw, errors, knownIds) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) { errors.push(`couldMerge: should be a list of { "ids": [...], "why": "..." }, got ${shown(raw)}; ignored.`); return []; }
  return raw.map((n, i) => {
    const here = `couldMerge[${i}]`;
    if (!isPlainObject(n)) { errors.push(`${here}: should be an object with "ids" and "why"; skipped.`); return null; }
    const why = str(n, 'why', here, errors);
    let ids = strList(n, 'ids', here, errors);
    if (knownIds) {
      const bad = ids.filter(x => !knownIds.has(x));
      if (bad.length) errors.push(`${here}: "ids" names ${bad.map(x => `"${x}"`).join(', ')}, which ${bad.length === 1 ? 'is' : 'are'} not an automation or service id; ignored.`);
      ids = ids.filter(x => knownIds.has(x));
    }
    return ids.length && why ? { ids, why } : null;
  }).filter(Boolean);
}
